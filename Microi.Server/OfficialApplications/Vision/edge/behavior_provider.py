"""行为提供器恢复门：驻留不等于繁忙，卸载回执也不等于已经排空。"""
import asyncio
import re
import time

import httpx


# 恢复空提示同样遵守已登记1B轻量profile，不能因默认上下文/线程数临时放大占用。
RECOVERY_LOAD_OPTIONS = {'num_ctx': 1024, 'num_batch': 32, 'num_thread': 2, 'num_gpu': 0}


def resident_model_state(payload, expected_model, expected_digest):
    if (not isinstance(expected_model, str) or not 1 <= len(expected_model) <= 200
            or not re.fullmatch('[a-f0-9]{64}', str(expected_digest))
            or not isinstance(payload, dict) or not isinstance(payload.get('models'), list)
            or len(payload['models']) > 8):
        raise ValueError('ProviderResidentCatalogInvalid')
    if not payload['models']:
        return 'Vacant'
    if len(payload['models']) != 1:
        # 本门只适用于已核验MAX_LOADED_MODELS=1的专用服务；重复同摘要也不能掩盖超额驻留。
        return 'Conflict'
    for row in payload['models']:
        if not isinstance(row, dict):
            raise ValueError('ProviderResidentCatalogInvalid')
        names = [row[key] for key in ('name', 'model') if key in row]
        if not names or any(name != expected_model for name in names) or row.get('digest') != expected_digest:
            return 'Conflict'
    return 'Compatible'


class OllamaRecoveryGate:
    """只操作宿主固定模型；调用方在恢复期间禁止新的行为请求并持有共享review锁。

    对单模型/单并发/单队列的既有专属提供器，先经scheduler空提示装载，再请求卸载，
    最后观察驻留目录真实清空。空提示没有图像/业务推理，不重投重启前的旧行为任务。
    实际CPU检测不等待这个门；恢复失败只使行为分项保持明确未知。
    """
    def __init__(self, model, digest, *, timeout=30., clock=time.monotonic, sleep=asyncio.sleep):
        if (not isinstance(model, str) or not 1 <= len(model) <= 200
                or not re.fullmatch('[a-f0-9]{64}', str(digest))
                or type(timeout) not in (int, float) or not .01 <= timeout <= 30):
            raise ValueError('ProviderRecoveryConfigurationInvalid')
        self.model, self.digest, self.timeout = model, digest, float(timeout)
        self.clock, self.sleep = clock, sleep
        self.ready, self.reason = False, 'ProviderRecoveryPending'
        self.generation = 0
        self.lock = asyncio.Lock()

    def invalidate(self, reason='ProviderRecoveryPending'):
        # 已发送的chat遇到超时/断线/取消，不能靠HTTP任务结束证明提供器也停止了。
        # 使旧恢复代次失效，下一次必须重新取得外部卸载与空驻留回执后才能准入。
        self.generation += 1
        self.ready = False
        self.reason = reason if isinstance(reason, str) and re.fullmatch('Provider[A-Za-z]{1,72}', reason) else 'ProviderRecoveryPending'

    def resident_allowed(self, payload):
        if not self.ready:
            return False
        try:
            state = resident_model_state(payload, self.model, self.digest)
        except ValueError:
            self.ready, self.reason = False, 'ProviderResidentCatalogInvalid'
            return False
        if state == 'Conflict':
            self.ready, self.reason = False, 'ProviderModelConflict'
            return False
        # 只有本进程恢复门已取得排空证据后，同摘要驻留才可复用；不能反推它一定空闲。
        # 新推理是否在途仍由所有入口共用的REVIEW_LOCK判定。
        return True

    @staticmethod
    def _receipt(response, model, reason):
        response.raise_for_status()
        value = response.json()
        if (not isinstance(value, dict) or value.get('model') != model
                or value.get('done') is not True or value.get('done_reason') != reason):
            raise ValueError('ProviderRecoveryReceiptInvalid')

    async def recover(self, client):
        """client须绑定受信Ollama base_url；本方法不接受请求传入Endpoint或模型名。"""
        if self.lock.locked():
            return False
        async with self.lock:
            self.ready, self.reason = False, 'ProviderRecoveryPending'
            generation = self.generation
            started = self.clock()
            def remaining():
                seconds = self.timeout-(self.clock()-started)
                if seconds <= 0:
                    raise TimeoutError()
                return seconds
            async def read_ps():
                response = await client.get('/api/ps', timeout=remaining())
                response.raise_for_status()
                state = resident_model_state(response.json(), self.model, self.digest)
                if state == 'Conflict':
                    self.reason = 'ProviderModelConflict'
                    raise ValueError(self.reason)
                return state
            try:
                async with asyncio.timeout(self.timeout):
                    response = await client.get('/api/tags', timeout=remaining())
                    response.raise_for_status()
                    catalog = response.json()
                    if not isinstance(catalog, dict) or not isinstance(catalog.get('models'), list) or len(catalog['models']) > 128:
                        raise ValueError('ProviderModelCatalogInvalid')
                    matching = [row for row in catalog['models'] if isinstance(row, dict)
                                and (row.get('name') == self.model or row.get('model') == self.model)]
                    if len(matching) != 1 or resident_model_state({'models': matching}, self.model, self.digest) != 'Compatible':
                        self.reason = 'ProviderModelConflict'
                        return False
                    await read_ps()
                    # 单独unload只登记过期，且冷装载尚未列入ps时可能立即返回。先经过同模型
                    # scheduler的load握手，覆盖旧冷装载/排队窗口，再卸载并等真实驻留清空。
                    response = await client.post('/api/generate', json={'model': self.model, 'stream': False,
                        'keep_alive': '5s', 'options': dict(RECOVERY_LOAD_OPTIONS)}, timeout=remaining())
                    self._receipt(response, self.model, 'load')
                    response = await client.post('/api/generate', json={'model': self.model, 'stream': False, 'keep_alive': 0}, timeout=remaining())
                    self._receipt(response, self.model, 'unload')
                    while True:
                        if await read_ps() == 'Vacant':
                            if generation != self.generation:
                                return False
                            self.ready, self.reason = True, 'ProviderRecoveryComplete'
                            return True
                        await self.sleep(min(.25, remaining()))
            except asyncio.CancelledError:
                self.reason = 'ProviderRecoveryCancelled'
                raise
            except TimeoutError:
                self.reason = 'ProviderRecoveryTimedOut'
            except (httpx.HTTPError, ValueError, TypeError, KeyError):
                if self.reason != 'ProviderModelConflict':
                    self.reason = 'ProviderRecoveryUnavailable'
            return False
