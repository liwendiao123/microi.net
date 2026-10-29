using Microi.net;
using Newtonsoft.Json.Linq;
using Xunit;

namespace Microi.Tests.Common;

public sealed class PublicResourceOffloadLegacyHashTests
{
    private static readonly string Sha = new('a', 64);

    [Theory]
    [InlineData("Sha256")]
    [InlineData("sha256")]
    [InlineData("ContentHash")]
    [InlineData("contentHash")]
    [InlineData("Hash")]
    [InlineData("hash")]
    public void AuthoritativeRawSha256AliasesUseOneNormalization(string field)
        => Assert.Equal(Sha, PublicResourceOffloadRuntime.AssetSha256(new JObject { [field] = Sha }));

    [Theory]
    [InlineData("uppercase", true)]
    [InlineData("sameAliases", true)]
    [InlineData("nullModern", true)]
    [InlineData("emptyModern", true)]
    [InlineData("conflict", false)]
    [InlineData("invalidModern", false)]
    [InlineData("invalidLegacy", false)]
    [InlineData("md5", false)]
    [InlineData("notHex", false)]
    [InlineData("number", false)]
    [InlineData("array", false)]
    [InlineData("object", false)]
    [InlineData("missing", false)]
    public void LegacyAliasCannotBypassPopulatedInvalidOrConflictingSha(string scenario, bool accepted)
    {
        var asset = new JObject { ["Hash"] = Sha };
        switch (scenario)
        {
            case "uppercase": asset["Hash"] = " " + Sha.ToUpperInvariant() + " "; break;
            case "sameAliases": asset["Sha256"] = Sha; break;
            case "nullModern": asset["Sha256"] = null; break;
            case "emptyModern": asset["Sha256"] = ""; break;
            case "conflict": asset["Sha256"] = new string('b', 64); break;
            case "invalidModern": asset["Sha256"] = "invalid"; break;
            case "invalidLegacy": asset["Sha256"] = Sha; asset["Hash"] = "invalid"; break;
            case "md5": asset["Hash"] = new string('a', 32); break;
            case "notHex": asset["Hash"] = new string('z', 64); break;
            case "number": asset["Hash"] = 123; break;
            case "array": asset["Hash"] = new JArray(Sha); break;
            case "object": asset["Hash"] = new JObject { ["Sha256"] = Sha }; break;
            case "missing": asset.Remove("Hash"); break;
        }
        Assert.Equal(accepted ? Sha : "", PublicResourceOffloadRuntime.AssetSha256(asset));
    }

    [Theory]
    [InlineData("valid", true)]
    [InlineData("wrongHash", false)]
    [InlineData("wrongSize", false)]
    [InlineData("conflict", false)]
    [InlineData("disabled", false)]
    [InlineData("expired", false)]
    [InlineData("version", false)]
    [InlineData("config", false)]
    public void ActualReadyPredicatePreservesEveryExistingGuard(string scenario, bool accepted)
    {
        var asset = new JObject { ["Hash"] = Sha, ["Size"] = 1024 };
        var state = new JObject { ["Enabled"] = true, ["State"] = "Ready", ["Version"] = "v1",
            ["TargetConfigHash"] = "config", ["HealthValidUntilUtc"] = 101,
            ["Assets"] = new JArray(new JObject { ["Path"] = "assets/model.glb", ["Sha256"] = Sha, ["Size"] = 1024 }) };
        if (scenario == "wrongHash") asset["Hash"] = new string('b', 64);
        if (scenario == "wrongSize") asset["Size"] = 1025;
        if (scenario == "conflict") asset["Sha256"] = new string('b', 64);
        if (scenario == "disabled") state["Enabled"] = false;
        if (scenario == "expired") state["HealthValidUntilUtc"] = 100;
        if (scenario == "version") state["Version"] = "v2";
        if (scenario == "config") state["TargetConfigHash"] = "other";
        Assert.Equal(accepted, PublicResourceOffloadRuntime.ReadyAssetMatches(state, "config", "v1", "assets/model.glb", asset, 100));
    }
}
