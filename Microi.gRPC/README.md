# Microi 吾码 gRPC 与多语言微服务示例

`Microi.net.Api` 的 gRPC 入口复用本机 ASP.NET 路由、鉴权和 MVC 管线。`FormRequest.json` 和 `FormReply.json` 沿用 JSON 参数与 `DosResult`，便于跨语言保留业务表的动态字段。RPC 服务位于 `microi.formengine.v1` 协议命名空间。

| RPC | 用途 |
| --- | --- |
| `ApiEngine.Invoke` | 按 `ApiEngineKey` 或配置的完整业务路径调用 JSON 接口引擎 |
| `ApiEngine.Login` | 调用 `platform-sys-user-session` 的密码登录动作，使用 JSON 中的 `Account`、`Pwd` 等原接口字段 |
| `ApiEngine.RefreshToken`、`ApiEngine.Logout` | 续签或退出当前 DiyToken 会话 |
| `Controller.Invoke` | 按已有路由和 HTTP 方法调用 Controller JSON 接口。同址已迁入接口引擎时，按原路由优先级执行 |
| `FormEngine.*` | 复用原有菜单、表权限、数据范围和表单事件 |

### FormEngine 方法

| RPC | 对应 HTTP Action |
| --- | --- |
| `GetFormData` | `POST /api/FormEngine/GetFormData` |
| `GetTableData` | `POST /api/FormEngine/GetTableData` |
| `GetTableDataCount` | `POST /api/FormEngine/GetTableDataCount` |
| `AddFormData` | `POST /api/FormEngine/AddFormData` |
| `UptFormData` | `POST /api/FormEngine/UptFormData` |
| `DelFormData` | `POST /api/FormEngine/DelFormData` |

业务 API 可用 V8 接口引擎编排 `V8.FormEngine`。迁移同址 Controller 接口时，应保留该接口原有的用户身份、权限、参数和响应契约。通用 RPC 处理一元 JSON，`204` 无正文通过 `http_status=204` 表示。文件传输、流式响应、WebSocket、重定向和第三方签名回调使用各自的协议入口。

## 主 API 连接

连接支持 HTTP/2 的 `Microi.net.Api` TLS 监听地址。反向代理需要将 gRPC 请求、响应头和 trailers 通过 HTTP/2 传到主 API。使用 Kestrel 原生 `Kestrel:Endpoints` 配置监听与证书。开发环境可为回环地址单独配置 `Http2` 明文监听。

例如，保留 HTTP 业务入口的同时，在 Kestrel 中为 gRPC 指定一个 TLS 端点。证书路径按部署环境填写，密码使用宿主秘密配置。

```json
{
  "Kestrel": {
    "Endpoints": {
      "Http": { "Url": "http://0.0.0.0:8080", "Protocols": "Http1" },
      "Grpc": {
        "Url": "https://0.0.0.0:8443",
        "Protocols": "Http2",
        "Certificate": { "Path": "/run/secrets/microi-grpc.pfx" }
      }
    }
  }
}
```

RPC 元数据传 `osclient` 和登录对应的稳定 `did`。登录及允许匿名的接口可省略 `authorization`，其他请求传 `authorization: Bearer <DiyToken>`。`lang` 可选。客户端检查 `DosResult.Code`，接收 `authorization` 响应元数据时更新会话。请求 JSON 上限为 1 MiB，响应 JSON 上限为 4 MiB。接口引擎沿用启用状态、`StopHttp`、匿名、ApiRole 和访问密钥策略。

## 运行五个示例

在 `Microi.gRPC` 目录执行。各示例使用 `MICROI_GRPC_URL` 设置主 API 地址，使用 `DEMO_PORT` 设置本地服务端口。默认地址分别为 `http://127.0.0.1:5082` 和 `127.0.0.1:8081`。同时运行时为每个语言选择不同的端口。

| 语言 | 启动 |
| --- | --- |
| .NET 10 | `dotnet run --project dotnet/Demo.csproj` |
| Node.js | 在 `nodejs` 执行 `npm install` 和 `npm start` |
| Python | 执行下方的依赖安装和生成命令 |
| PHP | 启用带 HTTP/2 支持的 cURL 扩展，执行 `php -S 127.0.0.1:8081 php/router.php` |
| Java 21 | 手写代码在 `java/Server.java`。执行 `mvn -f java/pom.xml package`，再执行 `java -jar java/target/formengine-grpc-demo-1.0.0.jar` |

```sh
python -m pip install -r python/requirements.txt
python -m grpc_tools.protoc -I proto --python_out=python --grpc_python_out=python proto/microi_form_engine.proto
python python/server.py
```

每个示例提供 `GET /readyz`、`POST /form/{RPC名}`、`POST /engine/{RPC名}` 和 `POST /controller/Invoke`。调用 `/engine/Login` 时传现有密码登录接口的 JSON。调用两个 `Invoke` 时，使用 `route` 指定引擎 Key 或路由，`method` 默认 `POST`，`json` 为原请求正文的 JSON 字符串，`query` 为字符串键值表。

调用 `POST /engine/Invoke` 获取当前用户。

```json
{"route":"platform-current-user","method":"POST","json":"{}"}
```

调用 `POST /controller/Invoke` 查询表单列表。

```json
{"route":"/api/FormEngine/GetTableData","method":"POST","json":"{\"FormEngineKey\":\"demo_records\",\"_PageIndex\":1,\"_PageSize\":10}"}
```

同一表单也可以用强类型 RPC 入口查询。请替换环境变量和表单标识。

```sh
curl --fail-with-body http://127.0.0.1:8081/form/GetTableData \
  -H "authorization: Bearer $MICROI_TOKEN" \
  -H "osclient: $MICROI_TENANT" \
  -H "did: $MICROI_DID" \
  -H 'content-type: application/json' \
  --data '{"FormEngineKey":"demo_records","_PageIndex":1,"_PageSize":10}'
```

使用实际业务表时传入对应 `FormEngineKey` 和已授权的 `_SysMenuId`。新增、更新和删除使用有写权限的测试表，并按 HTTP FormEngine 约定提交字段和值。

## 自动化验证

`tests/Fixture` 使用同一份 gRPC 服务端适配代码和内存数据，验证登录、接口引擎权限、通用 Controller、表单 CRUD 和租户隔离。使用 `dotnet run --project tests/Fixture/Fixture.csproj` 启动。以不同本地端口启动各示例，再运行 `node tests/check-demos.mjs dotnet=http://127.0.0.1:8081 nodejs=http://127.0.0.1:8082`，并追加其余语言的 `语言=http://127.0.0.1:端口` 参数。
