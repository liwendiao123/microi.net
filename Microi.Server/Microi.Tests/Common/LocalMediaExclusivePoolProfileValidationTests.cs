using System.Net;
using System.Text;
using Dos.Common;
using Microi.net;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

namespace Microi.Tests.Common;

public sealed class LocalMediaExclusivePoolProfileValidationTests
{
    [Theory]
    [InlineData("image", true, 1)]
    [InlineData("video", true, 1)]
    [InlineData("audio", true, 1)]
    [InlineData("image", false, 0)]
    [InlineData("audio", false, 0)]
    public async Task LegacyProfileEnableUsesOnlyTheAuthoritativeMainEndpointWithoutInventingApproval(
        string kind, bool explicitHybrid, int expected)
    {
        var directory = Path.Combine(Path.GetTempPath(), "microi-exclusive-profile-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(directory);
        try
        {
            var graph = kind == "audio" ? JObject.Parse("""
                {"1":{"class_type":"MicroiQwenTTS","inputs":{"text":"","voice_id":"Vivian","language":"Chinese","seed":0}},
                 "2":{"class_type":"SaveAudio","inputs":{"audio":["1",0],"filename_prefix":"microi"}}}
                """) : JObject.Parse("""
                {"1":{"class_type":"CheckpointLoaderSimple","inputs":{"ckpt_name":"fixture.safetensors"}},
                 "2":{"class_type":"CLIPTextEncode","inputs":{"text":""}},
                 "7":{"class_type":"SaveImage","inputs":{"images":["1",0]}}}
                """);
            var bytes = Encoding.UTF8.GetBytes(graph.ToString(Formatting.None));
            var hash = Convert.ToHexString(System.Security.Cryptography.SHA256.HashData(bytes)).ToLowerInvariant();
            await File.WriteAllBytesAsync(Path.Combine(directory, "legacy.json"), bytes);
            var profile = SaasLocalMediaProfileConfigurationTests.Profile("legacy-new", true);
            profile["GraphFile"] = "legacy.json"; profile["GraphSha256"] = hash; profile["Kind"] = kind;
            if (kind == "video") { profile["Frames"] = 121; profile["OutputKey"] = "videos"; }
            if (kind == "audio")
            {
                profile["Width"] = 0; profile["Height"] = 0; profile["Frames"] = 0; profile["OutputNode"] = "2";
                profile["OutputKey"] = "audio"; profile["Bindings"] = JArray.Parse("""
                    [{"Node":"1","Input":"text","Value":"Prompt"},{"Node":"1","Input":"voice_id","Value":"VoiceId"},
                     {"Node":"1","Input":"language","Value":"Language"},{"Node":"1","Input":"seed","Value":"Seed"}]
                    """);
            }
            var root = LocalMediaExclusivePoolRoutingTests.Configuration();
            root["WorkflowRoot"] = directory; root["Endpoint"] = "http://fixed-main.test/";
            ((JArray)root["Profiles"]!).Add(profile);
            if (!explicitHybrid) root.Remove("RoutingPolicy");
            var configuration = AiLocalMediaConfiguration.ParseConfiguration(root.ToString(), "fixture", true);
            var approvalsBefore = JObject.FromObject(configuration.Pool).ToString();
            using var handler = new InstalledSchema();
            using var http = new HttpClient(handler);
            var runtime = new AiLocalMediaTaskRuntime(http, (_, _) => configuration,
                _ => throw new InvalidOperationException("NoGpuStoreAllowed"), (_, _) => false);
            var result = await runtime.ValidateProfilesAsync("fixture", root.ToString(), new[] { "legacy-new" }, CancellationToken.None);
            Assert.Equal(expected, result.Code);
            if (expected == 1)
            {
                Assert.Single(handler.Calls);
                Assert.False(JObject.FromObject(result.Data).Value<bool>("InferenceSubmitted"));
            }
            else
            {
                Assert.Empty(handler.Calls);
                Assert.Equal("LocalMediaProfilePoolApprovalRequired", JObject.FromObject(result.Data).Value<string>("ReasonCode"));
            }
            Assert.Equal(approvalsBefore, JObject.FromObject(configuration.Pool).ToString());
        }
        finally
        {
            if (Directory.Exists(directory)) Directory.Delete(directory, true);
        }
    }

    private sealed class InstalledSchema : HttpMessageHandler
    {
        internal readonly List<Uri> Calls = [];
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            Assert.Equal(HttpMethod.Get, request.Method);
            Assert.Equal("fixed-main.test", request.RequestUri!.Host);
            Calls.Add(request.RequestUri);
            var schema = request.RequestUri.AbsolutePath.EndsWith("MicroiQwenTTS", StringComparison.Ordinal)
                ? JObject.Parse("""
                    {"MicroiQwenTTS":{"input":{"required":{"text":["STRING",{"multiline":true}],
                    "voice_id":[["Vivian"]],"language":[["Chinese"]],"seed":["INT",{"default":0}]}}}}
                    """) : JObject.Parse("""
                    {"CheckpointLoaderSimple":{"input":{"required":{"ckpt_name":[["fixture.safetensors"]]}}}}
                    """);
            return Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK)
            { Content = new StringContent(schema.ToString(Formatting.None), Encoding.UTF8, "application/json") });
        }
    }
}
