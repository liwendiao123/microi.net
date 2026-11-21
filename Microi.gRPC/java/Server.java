import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;
import com.google.protobuf.InvalidProtocolBufferException;
import com.google.protobuf.util.JsonFormat;
import io.grpc.Metadata;
import io.grpc.StatusRuntimeException;
import io.grpc.netty.shaded.io.grpc.netty.GrpcSslContexts;
import io.grpc.netty.shaded.io.grpc.netty.NettyChannelBuilder;
import io.grpc.stub.MetadataUtils;
import net.microi.grpc.v1.FormEngineGrpc;
import net.microi.grpc.v1.ApiEngineGrpc;
import net.microi.grpc.v1.ControllerGrpc;
import net.microi.grpc.v1.FormReply;
import net.microi.grpc.v1.FormRequest;
import net.microi.grpc.v1.RouteRequest;

import java.io.File;
import java.io.IOException;
import java.net.InetSocketAddress;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.util.Set;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;

public final class Server {
    private static final int MAX_BODY = 1024 * 1024;
    private static final Set<String> OPERATIONS = Set.of(
        "GetFormData", "GetTableData", "GetTableDataCount", "AddFormData", "UptFormData", "DelFormData");
    private static final Metadata.Key<String> AUTHORIZATION =
        Metadata.Key.of("authorization", Metadata.ASCII_STRING_MARSHALLER);

    public static void main(String[] arguments) throws Exception {
        var endpoint = URI.create(setting("MICROI_GRPC_URL", "http://127.0.0.1:5082"));
        var tls = "https".equals(endpoint.getScheme());
        var grpcPort = endpoint.getPort() >= 0 ? endpoint.getPort() : (tls ? 443 : 80);
        var builder = NettyChannelBuilder.forAddress(endpoint.getHost(), grpcPort);
        if (!tls) {
            builder.usePlaintext();
        } else if (System.getenv("MICROI_GRPC_CA_FILE") != null) {
            builder.sslContext(GrpcSslContexts.forClient()
                .trustManager(new File(System.getenv("MICROI_GRPC_CA_FILE"))).build());
        }
        var channel = builder.build();
        var forms = FormEngineGrpc.newBlockingStub(channel);
        var engine = ApiEngineGrpc.newBlockingStub(channel);
        var controllers = ControllerGrpc.newBlockingStub(channel);
        var server = HttpServer.create(new InetSocketAddress(
            setting("DEMO_BIND", "127.0.0.1"), Integer.parseInt(setting("DEMO_PORT", "8081"))), 16);
        server.setExecutor(Executors.newVirtualThreadPerTaskExecutor());
        server.createContext("/", exchange -> route(exchange, forms, engine, controllers));
        Runtime.getRuntime().addShutdownHook(new Thread(() -> {
            server.stop(0);
            channel.shutdownNow();
        }));
        server.start();
    }

    private static void route(HttpExchange exchange, FormEngineGrpc.FormEngineBlockingStub forms,
        ApiEngineGrpc.ApiEngineBlockingStub engine, ControllerGrpc.ControllerBlockingStub controllers) throws IOException {
        try (exchange) {
            var path = exchange.getRequestURI().getPath();
            if ("GET".equals(exchange.getRequestMethod()) && "/readyz".equals(path)) {
                respond(exchange, 200, "{\"status\":\"ready\"}");
                return;
            }
            var formCall = path.startsWith("/form/") && OPERATIONS.contains(path.substring(6));
            var sessionCall = Set.of("/engine/Login", "/engine/RefreshToken", "/engine/Logout").contains(path);
            var routeCall = "/engine/Invoke".equals(path) || "/controller/Invoke".equals(path);
            if (!"POST".equals(exchange.getRequestMethod()) || !(formCall || sessionCall || routeCall)) {
                respond(exchange, 404, "{}");
                return;
            }
            var body = exchange.getRequestBody().readNBytes(MAX_BODY + 1);
            if (body.length > MAX_BODY) {
                respond(exchange, 413, "{}");
                return;
            }
            var metadata = new Metadata();
            for (var name : new String[]{"authorization", "osclient", "did", "lang"}) {
                for (var value : exchange.getRequestHeaders().getOrDefault(name, java.util.List.of())) {
                    metadata.put(Metadata.Key.of(name, Metadata.ASCII_STRING_MARSHALLER), value);
                }
            }
            var headers = new AtomicReference<Metadata>();
            var trailers = new AtomicReference<Metadata>();
            var attach = MetadataUtils.newAttachHeadersInterceptor(metadata);
            var capture = MetadataUtils.newCaptureMetadataInterceptor(headers, trailers);
            var json = new String(body, StandardCharsets.UTF_8);
            var request = FormRequest.newBuilder().setJson(json).build();
            try {
                final FormReply reply;
                if (formCall) {
                    var call = forms.withInterceptors(attach, capture).withDeadlineAfter(10, TimeUnit.SECONDS);
                    reply = switch (path.substring(6)) {
                        case "GetFormData" -> call.getFormData(request);
                        case "GetTableData" -> call.getTableData(request);
                        case "GetTableDataCount" -> call.getTableDataCount(request);
                        case "AddFormData" -> call.addFormData(request);
                        case "UptFormData" -> call.uptFormData(request);
                        case "DelFormData" -> call.delFormData(request);
                        default -> throw new IllegalStateException();
                    };
                } else if (sessionCall) {
                    var call = engine.withInterceptors(attach, capture).withDeadlineAfter(10, TimeUnit.SECONDS);
                    reply = switch (path) {
                        case "/engine/Login" -> call.login(request);
                        case "/engine/RefreshToken" -> call.refreshToken(request);
                        case "/engine/Logout" -> call.logout(request);
                        default -> throw new IllegalStateException();
                    };
                } else {
                    var routeRequest = RouteRequest.newBuilder();
                    JsonFormat.parser().merge(json, routeRequest);
                    if ("/engine/Invoke".equals(path)) {
                        reply = engine.withInterceptors(attach, capture).withDeadlineAfter(10, TimeUnit.SECONDS)
                            .invoke(routeRequest.build());
                    } else {
                        reply = controllers.withInterceptors(attach, capture).withDeadlineAfter(10, TimeUnit.SECONDS)
                            .invoke(routeRequest.build());
                    }
                }
                var responseHeaders = headers.get();
                if (responseHeaders != null && responseHeaders.containsKey(AUTHORIZATION))
                    exchange.getResponseHeaders().set("authorization", responseHeaders.get(AUTHORIZATION));
                if (reply.getHttpStatus() == 204) {
                    exchange.sendResponseHeaders(204, -1);
                } else {
                    respond(exchange, 200, reply.getJson());
                }
            } catch (InvalidProtocolBufferException error) {
                respond(exchange, 400, "{\"error\":\"Invalid route request\"}");
            } catch (StatusRuntimeException error) {
                respond(exchange, 502, "{\"grpcStatus\":" + error.getStatus().getCode().value() + "}");
            }
        }
    }

    private static void respond(HttpExchange exchange, int status, String json) throws IOException {
        var body = json.getBytes(StandardCharsets.UTF_8);
        exchange.getResponseHeaders().set("Content-Type", "application/json");
        exchange.sendResponseHeaders(status, body.length);
        exchange.getResponseBody().write(body);
    }

    private static String setting(String name, String fallback) {
        return System.getenv().getOrDefault(name, fallback);
    }
}
