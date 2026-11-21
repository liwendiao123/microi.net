from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from urllib.parse import urlsplit

import grpc
from microi_form_engine_pb2 import FormRequest, RouteRequest
from microi_form_engine_pb2_grpc import ApiEngineStub, ControllerStub, FormEngineStub


endpoint = urlsplit(os.getenv("MICROI_GRPC_URL", "http://127.0.0.1:5082"))
target = f"{endpoint.hostname}:{endpoint.port or (443 if endpoint.scheme == 'https' else 80)}"
channel = (
    grpc.secure_channel(target, grpc.ssl_channel_credentials())
    if endpoint.scheme == "https"
    else grpc.insecure_channel(target)
)
routes = {
    "form": (FormEngineStub(channel), {"GetFormData", "GetTableData", "GetTableDataCount", "AddFormData", "UptFormData", "DelFormData"}),
    "engine": (ApiEngineStub(channel), {"Invoke", "Login", "RefreshToken", "Logout"}),
    "controller": (ControllerStub(channel), {"Invoke"}),
}


class Handler(BaseHTTPRequestHandler):
    def send_json(self, status, body, refreshed=None):
        content = body.encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(content)))
        if refreshed:
            self.send_header("authorization", refreshed)
        self.end_headers()
        self.wfile.write(content)

    def do_GET(self):
        if self.path == "/readyz":
            self.send_json(200, '{"status":"ready"}')
        else:
            self.send_json(404, "{}")

    def do_POST(self):
        segments = self.path.split("/")
        mapping = routes.get(segments[1]) if len(segments) == 3 else None
        if not mapping or segments[2] not in mapping[1]:
            self.send_json(404, "{}")
            return
        length = int(self.headers.get("Content-Length", "0"))
        if not 0 < length <= 1024 * 1024:
            self.send_json(413, "{}")
            return
        metadata = [(key, self.headers[key]) for key in ("authorization", "osclient", "did", "lang") if key in self.headers]
        try:
            operation = segments[2]
            body = self.rfile.read(length).decode("utf-8")
            request = RouteRequest(**json.loads(body)) if operation == "Invoke" else FormRequest(json=body)
            reply, call = getattr(mapping[0], operation).with_call(request, timeout=10, metadata=metadata)
            self.send_json(204 if reply.http_status == 204 else 200, "" if reply.http_status == 204 else reply.json,
                           dict(call.initial_metadata()).get("authorization"))
        except (ValueError, TypeError):
            self.send_json(400, "{}")
        except grpc.RpcError as error:
            self.send_json(502, json.dumps({"grpcStatus": error.code().value[0]}))


ThreadingHTTPServer(("127.0.0.1", int(os.getenv("DEMO_PORT", "8081"))), Handler).serve_forever()
