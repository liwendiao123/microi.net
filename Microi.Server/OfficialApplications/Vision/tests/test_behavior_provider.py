"""恢复握手与并发契约，HTTP夹具不等于真实Ollama或行为准确率。"""
import asyncio
import json
from pathlib import Path
import sys
import unittest

import httpx

sys.path.insert(0, str(Path(__file__).resolve().parents[1]/'edge'))
from behavior_provider import OllamaRecoveryGate, resident_model_state, RECOVERY_LOAD_OPTIONS

MODEL = 'fixture-fixed-model:1b'
DIGEST = 'e'*64
RESIDENT = {'name': MODEL, 'model': MODEL, 'digest': DIGEST, 'expires_at': '2100-01-01T00:00:00Z'}


class ProviderGateTests(unittest.IsolatedAsyncioTestCase):
    def fixture(self, *, catalog=None, ps=None, receipt=None, block=None, timeout=1.):
        calls = []; ps_rows = list(ps or [[], []])
        async def handle(request):
            body = json.loads(request.content) if request.content else None
            calls.append((request.method, request.url.path, body))
            if request.url.path == '/api/tags':
                return httpx.Response(200, json={'models': [RESIDENT]} if catalog is None else catalog)
            if request.url.path == '/api/ps':
                rows = ps_rows.pop(0) if len(ps_rows) > 1 else ps_rows[0]
                return httpx.Response(200, json={'models': rows})
            if block is not None:
                await block.wait()
            reason = 'unload' if body['keep_alive'] == 0 else 'load'
            return httpx.Response(200, json=(receipt(reason) if receipt else {'model': MODEL, 'done': True, 'done_reason': reason}))
        client = httpx.AsyncClient(base_url='http://fixture-provider', transport=httpx.MockTransport(handle))
        self.addAsyncCleanup(client.aclose)
        return OllamaRecoveryGate(MODEL, DIGEST, timeout=timeout), client, calls

    async def test_resident_model_is_not_an_inflight_signal(self):
        self.assertEqual(resident_model_state({'models': [RESIDENT]}, MODEL, DIGEST), 'Compatible')
        self.assertEqual(resident_model_state({'models': []}, MODEL, DIGEST), 'Vacant')
        self.assertEqual(resident_model_state({'models': [{**RESIDENT, 'digest': 'f'*64}]}, MODEL, DIGEST), 'Conflict')
        self.assertEqual(resident_model_state({'models': [{**RESIDENT, 'name': 'foreign'}]}, MODEL, DIGEST), 'Conflict')
        self.assertEqual(resident_model_state({'models': [RESIDENT, RESIDENT]}, MODEL, DIGEST), 'Conflict')
        with self.assertRaises(ValueError): resident_model_state({'models': None}, MODEL, DIGEST)

    async def test_cold_load_then_unload_then_empty_is_required_before_ready(self):
        gate, client, calls = self.fixture(ps=[[], [RESIDENT], []])
        self.assertFalse(gate.resident_allowed({'models': [RESIDENT]}))
        self.assertTrue(await gate.recover(client)); self.assertTrue(gate.ready)
        self.assertEqual([c[2]['keep_alive'] for c in calls if c[0] == 'POST'], ['5s', 0])
        loaded = next(c[2] for c in calls if c[0] == 'POST')
        self.assertEqual(loaded['options'], {'num_ctx': 1024, 'num_batch': 32, 'num_thread': 2, 'num_gpu': 0})
        self.assertNotIn('prompt', loaded); self.assertNotIn('images', loaded)
        self.assertTrue(gate.resident_allowed({'models': [RESIDENT]}))
        self.assertTrue(gate.resident_allowed({'models': []}))

    async def test_compatible_startup_resident_is_unloaded_before_reuse(self):
        gate, client, calls = self.fixture(ps=[[RESIDENT], [RESIDENT], []])
        self.assertTrue(await gate.recover(client))
        self.assertEqual(len([c for c in calls if c[0] == 'POST']), 2)

    async def test_tag_digest_mismatch_never_loads_or_unloads_any_model(self):
        gate, client, calls = self.fixture(catalog={'models': [{**RESIDENT, 'digest': 'f'*64}]})
        self.assertFalse(await gate.recover(client)); self.assertEqual(gate.reason, 'ProviderModelConflict')
        self.assertFalse(any(c[0] == 'POST' for c in calls))

    async def test_foreign_resident_never_unloaded_as_a_side_effect(self):
        gate, client, calls = self.fixture(ps=[[{**RESIDENT, 'name': 'foreign'}]])
        self.assertFalse(await gate.recover(client)); self.assertEqual(gate.reason, 'ProviderModelConflict')
        self.assertFalse(any(c[0] == 'POST' for c in calls))

    async def test_load_ack_must_be_a_strict_valid_receipt(self):
        for override in ({'done': False}, {'done': 1}, {'model': 'foreign'}, {'done_reason': 'unload'}):
            gate, client, calls = self.fixture(receipt=lambda reason: {'model': MODEL, 'done': True, 'done_reason': reason, **override})
            self.assertFalse(await gate.recover(client)); self.assertFalse(gate.ready)
            self.assertEqual(len([c for c in calls if c[0] == 'POST']), 1)

    async def test_unload_ack_without_observed_empty_stays_pending(self):
        gate, client, _ = self.fixture(ps=[[RESIDENT]], timeout=.03)
        self.assertFalse(await gate.recover(client)); self.assertFalse(gate.ready)
        self.assertEqual(gate.reason, 'ProviderRecoveryTimedOut')

    async def test_unload_wrong_reason_does_not_accept_an_empty_ps(self):
        gate, client, _ = self.fixture(receipt=lambda reason: {'model': MODEL, 'done': True, 'done_reason': 'load'})
        self.assertFalse(await gate.recover(client)); self.assertFalse(gate.ready)

    async def test_concurrent_recovery_has_no_second_load_queue(self):
        block = asyncio.Event(); gate, client, calls = self.fixture(block=block)
        task = asyncio.create_task(gate.recover(client))
        for _ in range(100):
            if any(c[0] == 'POST' for c in calls):
                break
            await asyncio.sleep(.001)
        self.assertFalse(await gate.recover(client)); self.assertFalse(gate.ready)
        block.set(); self.assertTrue(await task)
        self.assertEqual(len([c for c in calls if c[0] == 'POST']), 2)

    async def test_cancelled_or_timed_out_preload_never_admits_business_review(self):
        block = asyncio.Event(); gate, client, calls = self.fixture(block=block)
        task = asyncio.create_task(gate.recover(client))
        for _ in range(100):
            if any(c[0] == 'POST' for c in calls):
                break
            await asyncio.sleep(.001)
        task.cancel()
        with self.assertRaises(asyncio.CancelledError): await task
        self.assertFalse(gate.ready); self.assertEqual(gate.reason, 'ProviderRecoveryCancelled')
        self.assertFalse(gate.resident_allowed({'models': []}))

    async def test_conflict_after_recovery_revokes_admission(self):
        gate, client, _ = self.fixture(); self.assertTrue(await gate.recover(client))
        self.assertFalse(gate.resident_allowed({'models': [{**RESIDENT, 'digest': 'f'*64}]}))
        self.assertFalse(gate.ready); self.assertEqual(gate.reason, 'ProviderModelConflict')
        self.assertFalse(gate.resident_allowed({'models': [RESIDENT]}))

    async def test_bad_resident_shape_after_recovery_revokes_admission(self):
        gate, client, _ = self.fixture(); self.assertTrue(await gate.recover(client))
        self.assertFalse(gate.resident_allowed({'models': None})); self.assertFalse(gate.ready)

    async def test_uncertain_sent_chat_requires_new_recovery_even_for_empty_residency(self):
        gate, client, _ = self.fixture(); self.assertTrue(await gate.recover(client))
        gate.invalidate('ProviderTransportUncertain')
        self.assertFalse(gate.ready); self.assertEqual(gate.reason, 'ProviderTransportUncertain')
        self.assertFalse(gate.resident_allowed({'models': []}))
        self.assertFalse(gate.resident_allowed({'models': [RESIDENT]}))
        self.assertTrue(await gate.recover(client)); self.assertTrue(gate.ready)

    async def test_late_recovery_cannot_override_a_new_transport_invalidation(self):
        block = asyncio.Event(); gate, client, calls = self.fixture(block=block)
        task = asyncio.create_task(gate.recover(client))
        for _ in range(100):
            if any(c[0] == 'POST' for c in calls):
                break
            await asyncio.sleep(.001)
        gate.invalidate('ProviderTransportUncertain')
        block.set(); self.assertFalse(await task)
        self.assertFalse(gate.ready); self.assertEqual(gate.reason, 'ProviderTransportUncertain')


if __name__ == '__main__':
    unittest.main()
