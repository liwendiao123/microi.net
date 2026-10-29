using System;
using System.IO;
using System.Linq;
using System.Text;
using Microi.net;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;
using Xunit;

namespace Microi.Tests.Common;

// 直接调用 Core 解析器；模型只保留既有本地 GLB 的 JSON 元数据，不携带/下载 binary。
// 这些用例只验证依赖解析，不把文件格式正确当作源 ACL 或 Ready 证明。
public sealed class GenericPublicResourceWebpDependenciesTests
{
    private const string Key = "tenant/models/tree.glb";
    private static JObject Document() => JObject.Parse("""
        {"asset":{"version":"2.0"},"extensionsUsed":["EXT_texture_webp"],
         "extensionsRequired":["EXT_texture_webp"],"images":[{"bufferView":0,"mimeType":"image/webp"}],
         "textures":[{"extensions":{"EXT_texture_webp":{"source":0}}}]}
        """);
    private static JToken Webp(JObject root) => root["textures"]![0]!["extensions"]!["EXT_texture_webp"]!;
    private static string[] Parse(JObject root) => GenericPublicResourceDependencies.Gltf(
        Key, Encoding.UTF8.GetBytes(root.ToString(Formatting.None)), true).ToArray();
    private static void Reject(string code, JObject root) => Assert.Equal(code,
        Assert.Throws<ResourcePolicyException>(() => Parse(root)).Message);

    [Fact]
    public void EmbeddedWebpImageAddsNoExternalDependency() => Assert.Empty(Parse(Document()));

    [Fact]
    public void LocalGlbMetadataAcceptsNineEmbeddedWebpTextures()
    {
        var root = JObject.Parse(LocalGlbJson);
        Assert.Equal(9, ((JArray)root["images"]!).Count);
        Assert.Equal(9, ((JArray)root["textures"]!).Count);
        Assert.Empty(Parse(root));
    }

    [Fact]
    public void GlbContainerUsesTheSameCheckedWebpParser()
    {
        var json = Encoding.UTF8.GetBytes(Document().ToString(Formatting.None));
        var paddedLength = (json.Length + 3) & ~3;
        using var staged = new MemoryStream();
        using (var writer = new BinaryWriter(staged, Encoding.UTF8, true))
        {
            writer.Write(0x46546C67u); writer.Write(2u); writer.Write((uint)(12 + 8 + paddedLength + 12));
            writer.Write((uint)paddedLength); writer.Write(0x4E4F534Au); writer.Write(json);
            for (var i = json.Length; i < paddedLength; i++) writer.Write((byte)' ');
            writer.Write(4u); writer.Write(0x004E4942u); writer.Write(0u);
        }
        Assert.Empty(GenericPublicResourceDependencies.Glb(Key, staged, staged.Length));
    }

    [Fact]
    public void ExternalWebpAndFallbackImagesRemainInTheFullRelativeClosure()
    {
        var root = Document();
        root["images"] = JArray.Parse("""
            [{"uri":"../textures/fallback.png"},{"uri":"../textures/albedo.webp"},
             {"uri":"../textures/albedo.webp"}]
            """);
        root["buffers"] = JArray.Parse("""[{"uri":"mesh.bin","byteLength":4}]""");
        root["textures"]![0]!["source"] = 0;
        Webp(root)["source"] = 1;
        Assert.Equal(new[] { "tenant/models/mesh.bin", "tenant/textures/albedo.webp", "tenant/textures/fallback.png" }, Parse(root));
    }

    [Fact]
    public void EmbeddedDataWebpRemainsLocal()
    {
        var root = Document();
        root["images"] = JArray.Parse("""[{"uri":"data:image/webp;base64,AAAA"}]""");
        Assert.Empty(Parse(root));
    }

    [Theory]
    [InlineData("-1")]
    [InlineData("1")]
    [InlineData("2147483648")]
    [InlineData("922337203685477580812345")]
    [InlineData("0.0")]
    [InlineData("\"0\"")]
    [InlineData("true")]
    [InlineData("null")]
    [InlineData("{}")]
    [InlineData("[]")]
    public void WebpSourceMustBeAnInRangeInteger(string source)
    {
        var root = Document();
        Webp(root)["source"] = JToken.Parse(source);
        Reject("InvalidGltfWebpTextureSource", root);
    }

    [Fact]
    public void MissingSourceIsRejected()
    {
        var root = Document(); ((JObject)Webp(root)).Remove("source");
        Reject("InvalidGltfWebpTextureSource", root);
    }

    [Theory]
    [InlineData("null")]
    [InlineData("[]")]
    [InlineData("\"webp\"")]
    [InlineData("0")]
    public void WebpExtensionMustBeAnObject(string extension)
    {
        var root = Document();
        root["textures"]![0]!["extensions"]!["EXT_texture_webp"] = JToken.Parse(extension);
        Reject("InvalidGltfWebpTextureSource", root);
    }

    [Fact]
    public void MissingAndEmptyImageArraysCannotAuthorizeTextureSource()
    {
        var missing = Document(); missing.Remove("images");
        Reject("InvalidGltfWebpTextureSource", missing);
        var empty = Document(); empty["images"] = new JArray();
        Reject("InvalidGltfWebpTextureSource", empty);
    }

    [Theory]
    [InlineData("null")]
    [InlineData("{}")]
    [InlineData("\"texture\"")]
    public void TexturesMustBeABoundedArray(string textures)
    {
        var root = Document(); root["textures"] = JToken.Parse(textures);
        Reject("GltfResourceCountExceeded", root);
    }

    [Fact]
    public void TextureAndImageCountLimitsStillRejectRatherThanTruncate()
    {
        var textures = Document();
        textures["textures"] = new JArray(Enumerable.Range(0, 4097).Select(_ => new JObject()));
        Reject("GltfResourceCountExceeded", textures);
        var images = Document();
        images["images"] = new JArray(Enumerable.Range(0, 4097).Select(_ => JObject.Parse("{\"bufferView\":0}")));
        Reject("GltfResourceCountExceeded", images);
    }

    [Fact]
    public void TextureAndExtensionsNodesCannotHideMalformedWebp()
    {
        var texture = Document(); texture["textures"] = new JArray(JValue.CreateNull());
        Reject("InvalidGltfTexture", texture);
        var extensions = Document(); extensions["textures"]![0]!["extensions"] = new JArray();
        Reject("InvalidGltfExtensions", extensions);
    }

    [Theory]
    [InlineData("extensionsUsed")]
    [InlineData("extensionsRequired")]
    public void UnknownDeclaredExtensionsStillFailClosed(string field)
    {
        var root = Document(); ((JArray)root[field]!).Add("EXT_unknown");
        Reject("GltfExtensionDependencyUnsupported", root);
    }

    [Fact]
    public void UnknownTextureExtensionCannotHideBehindWebpSupport()
    {
        var root = Document();
        root["textures"]![0]!["extensions"]!["EXT_unknown"] = new JObject();
        Reject("GltfExtensionDependencyUnsupported", root);
    }

    [Theory]
    [InlineData("https://foreign.example/texture.webp", "DependencyIsNotRelativeObject")]
    [InlineData("//foreign.example/texture.webp", "RootAbsoluteDependencyRequiresRewrite")]
    [InlineData("texture.webp?signature=redacted", "DependencyIsNotRelativeObject")]
    [InlineData("../../../texture.webp", "DependencyEscapesBucket")]
    public void ExternalSignedOrEscapingWebpUrisRemainRejected(string uri, string code)
    {
        var root = Document(); root["images"] = new JArray(new JObject { ["uri"] = uri });
        Reject(code, root);
    }

    [Fact]
    public void InvalidEmbeddedWebpDataRemainsRejected()
    {
        var root = Document(); root["images"] = new JArray(new JObject { ["uri"] = "data:image/webp;base64,!" });
        Reject("InvalidEmbeddedGltfResource", root);
    }

    [Fact]
    public void ImageSourceShapeAndOrdinaryGltfCompatibilityArePreserved()
    {
        var ambiguous = Document(); ambiguous["images"]![0]!["uri"] = "texture.webp";
        Reject("AmbiguousGltfImageSource", ambiguous);
        var ordinary = JObject.Parse("""{"asset":{"version":"2.0"},"images":[{"uri":"texture.png"}],"textures":[{"source":0}]}""");
        Assert.Equal(new[] { "tenant/models/texture.png" }, Parse(ordinary));
    }

    // Local GLB raw SHA: 775b2f7aa82e811583eb87e6ced153de17d32452d447e3f9622c13313ff19c58.
    // JSON chunk only, 5476 bytes before trailing GLB padding removal; no binary asset or URL.
    private const string LocalGlbJson = """
        {"asset":{"generator":"glTF-Transform v4.5.0","version":"2.0"},"accessors":[{"type":"SCALAR","componentType":5123,"count":5664,"bufferView":9,"byteOffset":0},{"type":"SCALAR","componentType":5123,"count":116361,"bufferView":9,"byteOffset":11328},{"type":"SCALAR","componentType":5123,"count":1650,"bufferView":9,"byteOffset":244052},{"type":"VEC3","componentType":5126,"count":2306,"max":[1.1077524423599243,4.330084800720215,2.527428388595581],"min":[-0.8039038181304932,1.6758993864059448,-1.2167019844055176],"bufferView":10,"byteOffset":0},{"type":"VEC3","componentType":5126,"count":2306,"bufferView":10,"byteOffset":12},{"type":"VEC2","componentType":5126,"count":2306,"bufferView":10,"byteOffset":24},{"type":"VEC2","componentType":5126,"count":2306,"bufferView":10,"byteOffset":32},{"type":"VEC3","componentType":5126,"count":52578,"max":[1.5881683826446533,4.520979404449463,2.8588755130767822],"min":[-1.2953600883483887,1.4969559907913208,-1.3421955108642578],"bufferView":11,"byteOffset":0},{"type":"VEC3","componentType":5126,"count":52578,"bufferView":11,"byteOffset":12},{"type":"VEC2","componentType":5126,"count":52578,"bufferView":11,"byteOffset":24},{"type":"VEC2","componentType":5126,"count":52578,"bufferView":11,"byteOffset":32},{"type":"VEC3","componentType":5126,"count":529,"max":[0.7024835348129272,3.659592866897583,1.9051004648208618],"min":[-0.7156766057014465,-0.024031998589634895,-0.3710421621799469],"bufferView":12,"byteOffset":0},{"type":"VEC3","componentType":5126,"count":529,"bufferView":12,"byteOffset":12},{"type":"VEC2","componentType":5126,"count":529,"bufferView":12,"byteOffset":24},{"type":"VEC2","componentType":5126,"count":529,"bufferView":12,"byteOffset":32}],"bufferViews":[{"buffer":0,"byteOffset":2463872,"byteLength":121240},{"buffer":0,"byteOffset":2585112,"byteLength":77874},{"buffer":0,"byteOffset":2662992,"byteLength":38990},{"buffer":0,"byteOffset":2701984,"byteLength":120182},{"buffer":0,"byteOffset":2822168,"byteLength":61840},{"buffer":0,"byteOffset":2884008,"byteLength":87658},{"buffer":0,"byteOffset":2971672,"byteLength":366764},{"buffer":0,"byteOffset":3338440,"byteLength":232566},{"buffer":0,"byteOffset":3571008,"byteLength":100644},{"buffer":0,"byteOffset":0,"byteLength":247352,"target":34963},{"buffer":0,"byteOffset":247352,"byteLength":92240,"byteStride":40,"target":34962},{"buffer":0,"byteOffset":339592,"byteLength":2103120,"byteStride":40,"target":34962},{"buffer":0,"byteOffset":2442712,"byteLength":21160,"byteStride":40,"target":34962}],"samplers":[{"magFilter":9729,"minFilter":9987,"wrapS":10497,"wrapT":10497}],"textures":[{"sampler":0,"extensions":{"EXT_texture_webp":{"source":1}}},{"sampler":0,"extensions":{"EXT_texture_webp":{"source":0}}},{"sampler":0,"extensions":{"EXT_texture_webp":{"source":2}}},{"sampler":0,"extensions":{"EXT_texture_webp":{"source":4}}},{"sampler":0,"extensions":{"EXT_texture_webp":{"source":3}}},{"sampler":0,"extensions":{"EXT_texture_webp":{"source":5}}},{"sampler":0,"extensions":{"EXT_texture_webp":{"source":7}}},{"sampler":0,"extensions":{"EXT_texture_webp":{"source":6}}},{"sampler":0,"extensions":{"EXT_texture_webp":{"source":8}}}],"images":[{"name":"tree_small_02_branch_nor_gl","mimeType":"image/webp","bufferView":0},{"name":"tree_small_02_branch_diff","mimeType":"image/webp","bufferView":1},{"name":"tree_small_02_branch_rough","mimeType":"image/webp","bufferView":2},{"name":"tree_small_02_leaves_nor_gl","mimeType":"image/webp","bufferView":3},{"name":"tree_small_02_leaves_diff-tree_small_02_leaves_alpha","mimeType":"image/webp","bufferView":4},{"name":"tree_small_02_leaves_rough","mimeType":"image/webp","bufferView":5},{"name":"tree_small_02_nor_gl","mimeType":"image/webp","bufferView":6},{"name":"tree_small_02_diff","mimeType":"image/webp","bufferView":7},{"name":"tree_small_02_rough","mimeType":"image/webp","bufferView":8}],"buffers":[{"byteLength":3671656}],"materials":[{"name":"tree_small_02_branches","doubleSided":true,"pbrMetallicRoughness":{"metallicFactor":0,"baseColorTexture":{"index":0,"texCoord":1,"extensions":{"KHR_texture_transform":{"offset":[0,0.40000009536743164],"scale":[3,0.5999999046325684]}}},"metallicRoughnessTexture":{"index":2,"texCoord":1,"extensions":{"KHR_texture_transform":{"offset":[0,0.40000009536743164],"scale":[3,0.5999999046325684]}}}},"normalTexture":{"index":1,"texCoord":1,"extensions":{"KHR_texture_transform":{"offset":[0,0.40000009536743164],"scale":[3,0.5999999046325684]}}}},{"name":"tree_small_02_leaves","alphaMode":"BLEND","doubleSided":true,"pbrMetallicRoughness":{"metallicFactor":0,"baseColorTexture":{"index":3},"metallicRoughnessTexture":{"index":5}},"normalTexture":{"index":4}},{"name":"tree_small_02_trunk","doubleSided":true,"pbrMetallicRoughness":{"metallicFactor":0,"baseColorTexture":{"index":6},"metallicRoughnessTexture":{"index":8}},"normalTexture":{"index":7}}],"meshes":[{"name":"BezierCurve.002","primitives":[{"attributes":{"POSITION":3,"NORMAL":4,"TEXCOORD_0":5,"TEXCOORD_1":6},"mode":4,"material":0,"indices":0},{"attributes":{"POSITION":7,"NORMAL":8,"TEXCOORD_0":9,"TEXCOORD_1":10},"mode":4,"material":1,"indices":1},{"attributes":{"POSITION":11,"NORMAL":12,"TEXCOORD_0":13,"TEXCOORD_1":14},"mode":4,"material":2,"indices":2}]}],"nodes":[{"name":"tree_small_02_LOD0","mesh":0}],"scenes":[{"name":"Scene","nodes":[0]}],"scene":0,"extensionsUsed":["EXT_texture_webp","KHR_texture_transform"],"extensionsRequired":["EXT_texture_webp","KHR_texture_transform"]}
        """;
}
