// Parse only bytes already obtained through the native pinned-source reader.
// Parsing a user-provided manifest does not establish public/source authority.
using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Text;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

namespace Microi.net
{
    internal static class GenericPublicResourceDependencies
    {
        private const int MaxJsonBytes = 4 * 1024 * 1024;
        private static readonly UTF8Encoding Utf8 = new UTF8Encoding(false, true);
        // Unknown extensions may define a different external-resource mechanism;
        // reject them until its parser/publisher closure contract is implemented.
        private static readonly HashSet<string> KnownGltfExtensions = new HashSet<string>(StringComparer.Ordinal)
        {
            "KHR_texture_basisu", "EXT_texture_webp", "KHR_texture_transform", "KHR_materials_unlit", "KHR_mesh_quantization",
            "EXT_meshopt_compression", "KHR_draco_mesh_compression", "KHR_materials_variants"
        };
        private static ResourcePolicyException Error(string code) => new ResourcePolicyException(code);

        private static JObject Parse(byte[] bytes)
        {
            if (bytes == null || bytes.Length == 0 || bytes.Length > MaxJsonBytes) throw Error("DependencyManifestSizeExceeded");
            try
            {
                var settings = new JsonLoadSettings { DuplicatePropertyNameHandling = DuplicatePropertyNameHandling.Error };
                using var input = new StringReader(Utf8.GetString(bytes));
                using var reader = new JsonTextReader(input) { MaxDepth = 64, DateParseHandling = DateParseHandling.None };
                var value = JObject.Load(reader, settings);
                if (reader.Read()) throw Error("TrailingDependencyManifestData");
                return value;
            }
            catch (ResourcePolicyException) { throw; }
            catch { throw Error("InvalidDependencyManifest"); }
        }

        internal static IReadOnlyList<string> Gltf(string sourceKey, byte[] jsonBytes, bool binaryContainer = false)
        {
            GenericPublicResourcePlanner.ObjectKey(sourceKey);
            var root = Parse(jsonBytes);
            if (root.SelectToken("asset.version")?.Type != JTokenType.String
                || root.SelectToken("asset.version")?.Value<string>() != "2.0") throw Error("UnsupportedGltfVersion");
            foreach (var name in new[] { "extensionsUsed", "extensionsRequired" })
            {
                if (root[name] == null) continue;
                if (!(root[name] is JArray extensions) || extensions.Count > 64) throw Error("InvalidGltfExtensions");
                foreach (var item in extensions)
                    if (item.Type != JTokenType.String || !KnownGltfExtensions.Contains(item.Value<string>()))
                        throw Error("GltfExtensionDependencyUnsupported");
            }
            foreach (var name in new[] { "buffers", "images" })
            {
                if (root[name] == null) continue;
                if (!(root[name] is JArray resources) || resources.Count > 4096) throw Error("GltfResourceCountExceeded");
                for (var index = 0; index < resources.Count; index++)
                {
                    var resource = resources[index];
                    if (!(resource is JObject obj)) throw Error("InvalidGltfResource");
                    if (name == "buffers" && obj["uri"] == null && (!binaryContainer || index != 0))
                        throw Error("GltfExternalBufferUriRequired");
                    if (name == "images" && obj["uri"] == null && obj["bufferView"]?.Type != JTokenType.Integer)
                        throw Error("GltfImageSourceRequired");
                    if (name == "images" && obj["uri"] != null && obj["bufferView"] != null)
                        throw Error("AmbiguousGltfImageSource");
                }
            }
            ValidateWebpTextures(root);
            var keys = new SortedSet<string>(StringComparer.Ordinal);
            foreach (var property in root.Descendants().OfType<JProperty>().Where(x => x.Name == "uri"))
            {
                if (property.Value.Type != JTokenType.String) throw Error("InvalidGltfResourceUri");
                var uri = property.Value.Value<string>();
                if (uri.StartsWith("data:", StringComparison.Ordinal))
                {
                    // Embedded data requires no separate storage copy, but malformed
                    // data URIs are not classified as a complete dependency set.
                    var comma = uri.IndexOf(',');
                    if (comma < 5 || !uri.Substring(0, comma).EndsWith(";base64", StringComparison.Ordinal))
                        throw Error("UnsupportedEmbeddedGltfResource");
                    try { Convert.FromBase64String(uri.Substring(comma + 1)); }
                    catch { throw Error("InvalidEmbeddedGltfResource"); }
                    continue;
                }
                keys.Add(GenericPublicResourcePlanner.ResolveRelativeDependency(sourceKey, uri));
            }
            if (keys.Count > 4096) throw Error("GltfResourceCountExceeded");
            return keys.ToArray();
        }

        private static void ValidateWebpTextures(JObject root)
        {
            if (root["textures"] == null) return;
            if (!(root["textures"] is JArray textures) || textures.Count > 4096)
                throw Error("GltfResourceCountExceeded");
            foreach (var item in textures)
            {
                if (!(item is JObject texture)) throw Error("InvalidGltfTexture");
                if (texture["extensions"] == null) continue;
                if (!(texture["extensions"] is JObject extensions)) throw Error("InvalidGltfExtensions");
                foreach (var extension in extensions.Properties())
                    if (!KnownGltfExtensions.Contains(extension.Name)) throw Error("GltfExtensionDependencyUnsupported");
                if (extensions.Property("EXT_texture_webp") == null) continue;

                // WebP 扩展只能引用本清单 images；不能把字符串、浮点数或越界索引
                // 当作图片授权。所有 images URI（含普通 source 的回退图）仍由下方
                // 原有闭包遍历收集，并逐对象执行原生 ACL/版本/摘要校验。
                if (!(extensions["EXT_texture_webp"] is JObject webp)
                    || webp["source"]?.Type != JTokenType.Integer
                    || !int.TryParse(webp["source"].ToString(Formatting.None), NumberStyles.None,
                        CultureInfo.InvariantCulture, out var sourceIndex)
                    || !(root["images"] is JArray images) || sourceIndex >= images.Count)
                    throw Error("InvalidGltfWebpTextureSource");
            }
        }

        // The stream is a local staged copy, not a second OSS download. Only the
        // bounded JSON chunk is allocated; large binary chunks are seek-skipped.
        internal static IReadOnlyList<string> Glb(string sourceKey, Stream stagedObject, long expectedLength)
        {
            if (stagedObject == null || !stagedObject.CanSeek || !stagedObject.CanRead
                || expectedLength < 20 || expectedLength > uint.MaxValue || stagedObject.Length != expectedLength)
                throw Error("InvalidGlbStagingStream");
            stagedObject.Position = 0;
            using var reader = new BinaryReader(stagedObject, Utf8, true);
            if (reader.ReadUInt32() != 0x46546C67 || reader.ReadUInt32() != 2 || reader.ReadUInt32() != expectedLength)
                throw Error("InvalidGlbHeader");
            byte[] json = null; var sawBin = false; var chunk = 0;
            while (stagedObject.Position < expectedLength)
            {
                if (expectedLength - stagedObject.Position < 8) throw Error("TruncatedGlbChunkHeader");
                var length = reader.ReadUInt32(); var type = reader.ReadUInt32();
                if (length % 4 != 0 || length > expectedLength - stagedObject.Position) throw Error("InvalidGlbChunkLength");
                if (chunk == 0 && type != 0x4E4F534A) throw Error("GlbJsonMustBeFirst");
                if (type == 0x4E4F534A)
                {
                    if (json != null || length == 0 || length > MaxJsonBytes) throw Error("InvalidGlbJsonChunk");
                    json = reader.ReadBytes((int)length);
                }
                else if (type == 0x004E4942 && !sawBin) { sawBin = true; stagedObject.Seek(length, SeekOrigin.Current); }
                else throw Error("UnsupportedGlbChunk");
                chunk++;
            }
            if (json == null) throw Error("GlbJsonMissing");
            return Gltf(sourceKey, json, sawBin);
        }

        // Native caller first binds this file to the committed current build hash.
        // Local Vite assets are resolved as a unit; arbitrary JS is not parsed with
        // regex and arbitrary runtime fetch()/URL strings are NOT claimed covered.
        internal static IReadOnlyList<string> ViteManifest(string sourceRoot, byte[] manifestBytes, string entryId)
        {
            GenericPublicResourcePlanner.ObjectKey(sourceRoot);
            var manifest = Parse(manifestBytes);
            if (manifest.Count > 10000) throw Error("BuildManifestTooLarge");
            var pending = new Queue<string>(); pending.Enqueue(entryId);
            var seen = new HashSet<string>(StringComparer.Ordinal); var keys = new SortedSet<string>(StringComparer.Ordinal);
            string Asset(string path)
            {
                // Build output paths must be root-relative names, not URL paths or
                // parent-relative imports. Relative browser imports remain inside
                // this complete committed group after preserving its tree layout.
                return sourceRoot + "/" + GenericPublicResourcePlanner.ObjectKey(path);
            }
            while (pending.Count > 0)
            {
                var id = pending.Dequeue();
                if (!seen.Add(id)) continue;
                if (!(manifest[id] is JObject item)) throw Error("BuildManifestImportMissing");
                if (item["file"]?.Type != JTokenType.String) throw Error("BuildManifestFileMissing");
                keys.Add(Asset(item.Value<string>("file")));
                foreach (var field in new[] { "imports", "dynamicImports", "css", "assets" })
                {
                    if (item[field] == null) continue;
                    if (!(item[field] is JArray list) || list.Count > 10000) throw Error("InvalidBuildManifestReferences");
                    foreach (var value in list)
                    {
                        if (value.Type != JTokenType.String) throw Error("InvalidBuildManifestReferences");
                        if (field == "imports" || field == "dynamicImports") pending.Enqueue(value.Value<string>());
                        else keys.Add(Asset(value.Value<string>()));
                    }
                }
            }
            return keys.ToArray();
        }
    }
}
