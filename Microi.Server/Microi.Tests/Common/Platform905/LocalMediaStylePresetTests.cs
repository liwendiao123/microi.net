using System.Security.Cryptography;
using System.Text;
using Microi.net;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

namespace Microi.AI.Tests;

public sealed class LocalMediaStylePresetTests
{
    private sealed class UnexpectedNetworkHandler : HttpMessageHandler
    {
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
            => throw new InvalidOperationException("Approved speech graph must not request loader metadata");
    }
    private static LocalMediaProfile Profile(bool style = true) => new()
    {
        Key = "qwen-tts-customvoice", Kind = "audio", Enabled = true, Version = style ? "2" : "1",
        MinimumFreeVramMiB = 16384, OutputNode = "2", OutputKey = "audio",
        Bindings = style ? [new() { Node = "1", Input = "text", Value = "Prompt" },
            new() { Node = "1", Input = "voice_id", Value = "VoiceId" },
            new() { Node = "1", Input = "language", Value = "Language" },
            new() { Node = "1", Input = "seed", Value = "Seed" },
            new() { Node = "1", Input = "style_preset", Value = "StylePreset" }]
            : [new() { Node = "1", Input = "text", Value = "Prompt" },
            new() { Node = "1", Input = "voice_id", Value = "VoiceId" },
            new() { Node = "1", Input = "language", Value = "Language" },
            new() { Node = "1", Input = "seed", Value = "Seed" }]
    };
    private static LocalMediaRequest Request(string? style = null) => new()
    {
        WorkflowKey = "qwen-tts-customvoice", Prompt = "灯塔还亮着。", Frames = 0, Seed = 1,
        Speech = new() { VoiceId = "Vivian", Language = "Chinese", StylePreset = style }
    };
    private static JObject Graph(bool style = true)
    {
        var value = JObject.Parse("{'1':{class_type:'MicroiQwenTTS',inputs:{text:'',voice_id:'Vivian',language:'Chinese',seed:0}},'2':{class_type:'SaveAudio',inputs:{audio:['1',0],filename_prefix:'microi/voice'}}}");
        if (style) value["1"]!["inputs"]!["style_preset"] = "";
        return value;
    }
    [Theory]
    [InlineData(null)]
    [InlineData("")]
    public void NaturalSpeechAndWholeRequestRetainExactLegacyJsonAndHash(string? style)
    {
        const string legacy = "{\"WorkflowKey\":\"qwen-tts-customvoice\",\"Prompt\":\"灯塔还亮着。\",\"NegativePrompt\":null,\"Width\":0,\"Height\":0,\"Frames\":0,\"Seed\":1,\"ReferenceImages\":null,\"Speech\":{\"VoiceId\":\"Vivian\",\"Language\":\"Chinese\"},\"AudioReference\":null,\"DrivingVideoReference\":null}";
        var actual = JsonConvert.SerializeObject(Request(style));
        Assert.Equal(legacy, actual);
        Assert.Equal(Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(legacy))),
            Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(actual))));
    }
    [Fact]
    public void NaturalLegacyGraphAndAllOriginalVoiceLanguagePairsRemainSupported()
    {
        foreach (var voice in AiLocalMediaAudioAssets.Voices)
        foreach (var language in AiLocalMediaAudioAssets.Languages)
        {
            var request = Request(); request.Speech.VoiceId = voice; request.Speech.Language = language;
            var result = AiLocalMediaConfiguration.BindGraph(Graph(false), Profile(false), request, []);
            Assert.Null(result["1"]!["inputs"]!["style_preset"]);
            Assert.Equal(voice, result["1"]!["inputs"]!.Value<string>("voice_id"));
        }
    }
    [Theory]
    [InlineData("free prompt")]
    [InlineData("scifirestrained")]
    [InlineData("SciFiRestrained ")]
    [InlineData("../../preset")]
    public void UnknownPresetRejectedBeforeGraphBinding(string value)
        => Assert.Throws<InvalidOperationException>(() => AiLocalMediaConfiguration.BindGraph(Graph(), Profile(), Request(value), []));
    [Theory]
    [InlineData("Serena", "Chinese")]
    [InlineData("Vivian", "English")]
    public void RestrictedPresetCannotChangeVoiceOrLanguage(string voice, string language)
    {
        var request = Request("SciFiRestrained"); request.Speech.VoiceId = voice; request.Speech.Language = language;
        Assert.Throws<InvalidOperationException>(() => AiLocalMediaConfiguration.ValidateRequest(request, Profile()));
    }
    [Fact]
    public void NonemptyStyleRequiresApprovedBindingAndDoesNotMutateTemplate()
    {
        Assert.Throws<InvalidOperationException>(() => AiLocalMediaConfiguration.ValidateRequest(Request("SciFiRestrained"), Profile(false)));
        var graph = Graph(); var before = graph.ToString(Formatting.None);
        var bound = AiLocalMediaConfiguration.BindGraph(graph, Profile(), Request("SciFiRestrained"), []);
        Assert.Equal("SciFiRestrained", bound["1"]!["inputs"]!.Value<string>("style_preset"));
        Assert.Equal(before, graph.ToString(Formatting.None));
        Assert.Equal("SaveAudio", bound["2"]!.Value<string>("class_type"));
    }
    [Theory]
    [InlineData("missing")]
    [InlineData("class")]
    [InlineData("array")]
    [InlineData("prepopulated")]
    [InlineData("duplicate")]
    public void StyleCapabilityRequiresExactGraphAndBinding(string failure)
    {
        var graph = Graph(); var profile = Profile();
        if (failure == "missing") ((JObject)graph["1"]!["inputs"]!).Remove("style_preset");
        if (failure == "class") graph["1"]!["class_type"] = "OtherNode";
        if (failure == "array") graph["1"]!["inputs"]!["style_preset"] = new JArray("1", 0);
        if (failure == "prepopulated") graph["1"]!["inputs"]!["style_preset"] = "SciFiRestrained";
        if (failure == "duplicate") profile.Bindings.Add(new() { Node = "1", Input = "style_preset", Value = "StylePreset" });
        Assert.Throws<InvalidOperationException>(() => AiLocalMediaConfiguration.BindGraph(graph, profile, Request("SciFiRestrained"), []));
    }
    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task ActualCatalogProjectsOnlyCapabilitiesOfVerifiedApprovedGraph(bool style)
    {
        var root = Path.Combine(Path.GetTempPath(), "nz-style-catalog-" + Guid.NewGuid().ToString("N")); Directory.CreateDirectory(root);
        var profile = Profile(style); profile.GraphFile = "graph.json";
        var file = Path.Combine(root, profile.GraphFile); var bytes = Encoding.UTF8.GetBytes(Graph(style).ToString(Formatting.None));
        File.WriteAllBytes(file, bytes); profile.GraphSha256 = Convert.ToHexString(SHA256.HashData(bytes)).ToLowerInvariant();
        // 真实 V1 配置始终带固定 Endpoint；V2 按该身份分组缓存，不能用缺地址的夹具误报目录不可用。
        // 当前语音图没有模型加载节点，应完全离线；禁止测试无意请求本机或远端服务。
        var config = new AiLocalMediaConfiguration { Endpoint = "http://comfy.test", WorkflowRoot = root, Profiles = [profile] };
        try
        {
            using var http = new HttpClient(new UnexpectedNetworkHandler());
            var runtime = new AiLocalMediaTaskRuntime(http, (_, _) => config, _ => throw new Exception("NoGpuStoreExpected"), (_, _) => false);
            var result = await runtime.GetModelsAsync("nz", new JObject { ["Id"] = "owner" });
            Assert.Equal(1, result.Code); var actual = JObject.FromObject(result.Data)["Profiles"]![0]!;
            Assert.Equal(style ? new[] { "", "SciFiRestrained" } : new[] { "" }, actual["StylePresets"]!.ToObject<string[]>());
            if (style)
            {
                Assert.Equal(new[] { "Vivian" }, actual["StyledVoiceIds"]!.ToObject<string[]>());
                File.AppendAllText(file, " ");
                Assert.NotEqual(1, (await runtime.GetModelsAsync("nz", new JObject { ["Id"] = "owner" })).Code);
            }
            else
            {
                Assert.Equal(JTokenType.Null, actual["StyledVoiceIds"]!.Type);
                Assert.Equal(new[] { "" }, AiLocalMediaAudioAssets.ApprovedStylePresets(config, profile));
            }
        }
        finally { File.Delete(file); Directory.Delete(root); }
    }
}
