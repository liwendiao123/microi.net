using System.Diagnostics;
using System.Globalization;
using System.Reflection;
using Microi.License;
using Microi.net;
using Newtonsoft.Json.Linq;

namespace Dos.Common.Tests;
public class TenantLicensePolicyTests
{
    [Fact]
    public void RuntimePolicyReadsDoNotRecollectOrMutateHardwareIdentity()
    {
        // 隔离已验签运行态；旧 Snapshot 会调用诊断 API 重采集 HID，此断言锁定请求热路径边界。
        var flags = System.Reflection.BindingFlags.Static | System.Reflection.BindingFlags.NonPublic;
        var initialized = typeof(MicroiLicense).GetField("_initialized", flags)!;
        var information = typeof(MicroiLicense).GetField("_licenseInfo", flags)!;
        var product = typeof(MicroiLicense).GetProperty("ProductType")!;
        var previousInitialized = initialized.GetValue(null); var previousInformation = information.GetValue(null); var previousProduct = product.GetValue(null);
        var signed = new Microi.License.LicenseInfo { HID = "signed-hardware-id", ProductType = "Enterprise", ExpirationDate = DateTime.UtcNow.AddDays(2) };
        try
        {
            initialized.SetValue(null, true); information.SetValue(null, signed); product.SetValue(null, "Enterprise");
            for (var i = 0; i < 3; i++) Assert.Equal("Enterprise", TenantLicensePolicy.Snapshot(null)["ProductType"]);
            Assert.Equal("signed-hardware-id", signed.HID);
            product.SetValue(null, "");
            var expired = TenantLicensePolicy.Snapshot(null);
            Assert.Equal("OpenSource", expired["ProductType"]);
            Assert.Equal("Enterprise", expired["SystemProductType"]);
            information.SetValue(null, null);
            Assert.Equal("OpenSource", TenantLicensePolicy.Snapshot(null)["ProductType"]);
            Assert.Equal("OpenSource", TenantLicensePolicy.SystemReminderEdition());
            information.SetValue(null, new Microi.License.LicenseInfo { ProductType = "Enterprise", ExpirationDate = DateTime.MinValue });
            var missingExpiry = TenantLicensePolicy.Snapshot(null);
            Assert.Equal("OpenSource", missingExpiry["SystemProductType"]);
            Assert.True(string.IsNullOrEmpty(missingExpiry["SystemLicenseExpirationDate"]?.Value<string>()));
            Assert.Equal("OpenSource", TenantLicensePolicy.SystemReminderEdition());
            information.SetValue(null, new Microi.License.LicenseInfo { ProductType = "Enterprise", ExpirationDate = DateTime.UtcNow.AddDays(-2) });
            Assert.Equal("Enterprise", TenantLicensePolicy.SystemReminderEdition());
            Assert.NotNull(TenantLicensePolicy.Snapshot(null)["SystemLicenseExpirationDate"]);
        }
        finally
        {
            initialized.SetValue(null, previousInitialized); information.SetValue(null, previousInformation); product.SetValue(null, previousProduct);
        }
    }

    private static readonly DateTime Now = new(2026, 9, 26, 0, 0, 0, DateTimeKind.Utc);
    [Fact]
    public void MissingChildAuthorizationInheritsAtRuntimeWithoutCopyingConfiguration()
    {
        Assert.False(Microi.net.TenantConfigurationSecurity.ShouldCopyFromMain("LicenseProductType"));
        Assert.False(Microi.net.TenantConfigurationSecurity.ShouldCopyFromMain("LicenseExpirationDate"));
        var end = Now.AddYears(10);
        var main = TenantLicensePolicy.Resolve("Enterprise", end, null, false, Now);
        foreach (var child in new JObject?[] { null, new JObject() })
        {
            var value = TenantLicensePolicy.Resolve("Enterprise", end, child, true, Now);
            Assert.Equal(main, value);
            Assert.Equal("Enterprise", value.Value<string>("ProductType"));
            Assert.Equal(end.ToString("o"), value.Value<string>("LicenseExpirationDate"));
            Assert.False(value.Value<bool>("HasTenantOverride"));
        }
    }

    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData(" \t ")]
    public void BlankEditionInheritsEvenWithALeftoverExpiry(string? product)
    {
        var parentEnd = Now.AddYears(10);
        var child = new JObject { ["LicenseProductType"] = product, ["LicenseExpirationDate"] = Now.AddDays(-5).ToString("o") };
        var value = TenantLicensePolicy.Resolve("Enterprise", parentEnd, child, true, Now);

        Assert.Equal("Enterprise", value.Value<string>("ProductType"));
        Assert.Equal(parentEnd.ToString("o"), value.Value<string>("LicenseExpirationDate"));
        Assert.False(value.Value<bool>("HasTenantOverride"));
        Assert.Null(value.Value<string>("TenantLicenseExpirationDate"));
        Assert.Null(value.Value<string>("TenantProductType"));
    }

    [Theory]
    [InlineData("OpenSource")]
    [InlineData(" opensource ")]
    public void ExplicitOpenSourceOverridesTheParentAndHasNoEffectiveExpiry(string product)
    {
        var parentEnd = Now.AddYears(10);
        var child = new JObject { ["LicenseProductType"] = product, ["LicenseExpirationDate"] = Now.AddDays(5).ToString("o") };
        var value = TenantLicensePolicy.Resolve("Enterprise", parentEnd, child, true, Now);

        Assert.Equal("OpenSource", value.Value<string>("ProductType"));
        Assert.Null(value.Value<string>("LicenseExpirationDate"));
        Assert.Null(value.Value<string>("TenantLicenseExpirationDate"));
        Assert.Equal(parentEnd.ToString("o"), value.Value<string>("SystemLicenseExpirationDate"));
        Assert.True(value.Value<bool>("HasTenantOverride"));
    }

    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData(" \t ")]
    [InlineData("OpenSource")]
    [InlineData(" opensource ")]
    public void InheritanceAndExplicitOpenSourceCanBeSavedWithoutAnExpiry(string? product)
    {
        Assert.Null(TenantLicensePolicy.Validate("OpenSource", null, product, null, Now));
        Assert.Null(TenantLicensePolicy.Validate("Enterprise", Now.AddDays(10), product, "", Now));
        Assert.NotNull(TenantLicensePolicy.Validate("Enterprise", Now.AddDays(10), product, Now.AddDays(2).ToString("o"), Now));
    }

    [Fact]
    public void UnknownEditionCannotBeSavedAsAValidSelection()
    {
        var parentEnd = Now.AddDays(10);
        var child = new JObject { ["LicenseProductType"] = "Unknown", ["LicenseExpirationDate"] = Now.AddDays(2).ToString("o") };
        Assert.NotNull(TenantLicensePolicy.Validate("Enterprise", parentEnd, "Unknown", null, Now));
        Assert.Equal("OpenSource", TenantLicensePolicy.Resolve("Enterprise", parentEnd, child, true, Now).Value<string>("ProductType"));
    }

    [Fact]
    public void ChildCannotOutliveOrUpgradeParentAndExpiresIndependently()
    {
        var child = new JObject { ["LicenseProductType"] = "Enterprise", ["LicenseExpirationDate"] = Now.AddYears(20).ToString("o") };
        var value = TenantLicensePolicy.Resolve("Personal", Now.AddYears(10), child, true, Now);
        Assert.Equal("Personal", value["ProductType"]);
        Assert.Equal(Now.AddYears(10).ToString("o"), value["LicenseExpirationDate"]);
        Assert.Equal(value["LicenseExpirationDate"], value["TenantLicenseExpirationDate"]);
        Assert.Equal("Personal", value["TenantProductType"]);
        child["LicenseExpirationDate"] = Now.AddMinutes(-1).ToString("o");
        Assert.Equal("OpenSource", TenantLicensePolicy.Resolve("Enterprise", Now.AddYears(10), child, true, Now)["ProductType"]);
        child["LicenseExpirationDate"] = "bad";
        Assert.Equal("OpenSource", TenantLicensePolicy.Resolve("Enterprise", Now.AddYears(10), child, true, Now)["ProductType"]);
    }

    [Fact]
    public void ChildEnterpriseTrialUsesItsOwnTermAndExpiresWithoutRevertingToParent()
    {
        var parentEnd = Now.AddYears(10);
        var trialEnd = Now.AddDays(30);
        var child = new JObject { ["LicenseProductType"] = "Enterprise", ["LicenseExpirationDate"] = trialEnd.ToString("o") };

        var active = TenantLicensePolicy.Resolve("Enterprise", parentEnd, child, true, Now);
        Assert.True(active.Value<bool>("HasTenantOverride"));
        Assert.Equal("Enterprise", active.Value<string>("ProductType"));
        Assert.Equal(trialEnd.ToString("o"), active.Value<string>("LicenseExpirationDate"));
        var expired = TenantLicensePolicy.Resolve("Enterprise", parentEnd, child, true, trialEnd);
        Assert.Equal("OpenSource", expired.Value<string>("ProductType"));
        Assert.Equal(trialEnd.ToString("o"), expired.Value<string>("LicenseExpirationDate"));
    }

    [Theory]
    [InlineData("OpenSource", 30)]
    [InlineData("Enterprise", -1)]
    [InlineData("Enterprise", 0)]
    [InlineData("Enterprise", null)]
    public void InheritanceAndTenantTrialRequireAValidParent(string edition, int? remainingDays)
    {
        var child = new JObject { ["LicenseProductType"] = "Enterprise", ["LicenseExpirationDate"] = Now.AddDays(10).ToString("o") };
        var end = remainingDays.HasValue ? Now.AddDays(remainingDays.Value) : (DateTime?)null;

        Assert.Equal("OpenSource", TenantLicensePolicy.Resolve(edition, end, new JObject(), true, Now).Value<string>("ProductType"));
        Assert.Equal("OpenSource", TenantLicensePolicy.Resolve(edition, end, child, true, Now).Value<string>("ProductType"));
    }

    [Fact]
    public void LicensePageEditionBadgeAndOnlineAiUseTheCurrentChildGrant()
    {
        const string tenant = "license-policy-fixture-child";
        var mainEnd = DateTime.UtcNow.AddDays(90);
        var trialEnd = mainEnd.AddDays(-30);
        var expiredEnd = DateTime.UtcNow.AddDays(-1);
        var row = new JObject();
        var db = new Dos.ORM.DbSession(Dos.ORM.DatabaseType.MySql, "Server=127.0.0.1;Database=license_fixture");
        var client = new OsClientSecret { OsClient = tenant, OsClientModel = row, Db = db, DbRead = db };
        var signed = new Microi.License.LicenseInfo { ProductType = "Enterprise", ExpirationDate = mainEnd };
        var runtime = new Dictionary<string, object>
        {
            ["_initialized"] = true,
            ["_licenseInfo"] = signed,
            ["_productType"] = "Enterprise",
            ["_confirmedUntil"] = mainEnd.Ticks,
            ["_confirmedAtTimestamp"] = Stopwatch.GetTimestamp()
        };
        // 只注入组件测试的已验签运行态和租户快照。该路径不连接数据库，也不调用签发站。
        var flags = BindingFlags.Static | BindingFlags.NonPublic;
        var fields = runtime.Select(pair => (Field: typeof(MicroiLicense).GetField(pair.Key, flags), pair.Value))
            .Where(entry => entry.Field != null)
            .Select(entry => (Field: entry.Field!, Before: entry.Field!.GetValue(null), entry.Value))
            .ToArray();
        Assert.True(OsClientExtend.ClientList.TryAdd(tenant, client));
        try
        {
            foreach (var entry in fields) entry.Field.SetValue(null, entry.Value);
            using var scope = V8TenantContext.Enter(tenant, "license-policy-tests");
            var reader = new PlatformLicenseReader();
            var editionProvider = new PlatformProductEditionProvider();
            var ai = new MicroiFeatureLicense();
            foreach (var sample in new[]
            {
                (Edition: "", End: mainEnd, Product: "Enterprise", Label: "企业版", Licensed: true),
                (Edition: "Enterprise", End: trialEnd, Product: "Enterprise", Label: "企业版", Licensed: true),
                (Edition: "Enterprise", End: expiredEnd, Product: "OpenSource", Label: "开源版", Licensed: false)
            })
            {
                row["LicenseProductType"] = sample.Edition;
                row["LicenseExpirationDate"] = sample.End.ToString("o");
                var state = reader.ReadVerification();
                Assert.Equal(sample.Product, state.Value<string>("ProductType"));
                Assert.Equal(sample.End.ToString("yyyy-MM-dd HH:mm:ss", CultureInfo.InvariantCulture), state.Value<string>("ExpirationDate"));
                Assert.Equal(sample.Licensed, state.Value<bool>("IsLicensed"));
                Assert.Equal(sample.Label, editionProvider.GetProductEdition());
                var aiState = ai.GetOnlineAiLicenseState();
                Assert.Equal(sample.Product, aiState.ProductType);
                Assert.Equal(sample.Licensed, aiState.IsLicensed);
            }
        }
        finally
        {
            foreach (var entry in fields) entry.Field.SetValue(null, entry.Before);
            OsClientExtend.ClientList.TryRemove(tenant, out _);
        }
    }
    [Theory]
    [InlineData("Enterprise", "Personal", 5, true)]
    [InlineData("Enterprise", "Enterprise", 10, true)]
    [InlineData("Enterprise", "Enterprise", 11, false)]
    [InlineData("Personal", "Enterprise", 1, false)]
    [InlineData("OpenSource", "Personal", 1, false)]
    [InlineData("Enterprise", "Personal", 0, false)]
    public void WritesValidateParentUpperBound(string parent, string child, int years, bool valid)
        => Assert.Equal(valid, TenantLicensePolicy.Validate(parent, Now.AddYears(10), child, Now.AddYears(years).ToString("o"), Now) == null);

    [Fact]
    public void ExpiredParentRetainsChildReminderWhileRuntimeRightsStayRevoked()
    {
        var child = new JObject { ["LicenseProductType"] = "Personal", ["LicenseExpirationDate"] = Now.AddDays(-2).ToString("o") };
        var value = TenantLicensePolicy.Resolve("", Now.AddDays(-1), child, true, Now, "Enterprise");
        Assert.Equal("OpenSource", value["ProductType"]);
        Assert.Equal("Personal", value["TenantProductType"]);
        Assert.Equal(Now.AddDays(-2).ToString("o"), value["TenantLicenseExpirationDate"]);
    }

    [Fact]
    public void ByWhereCannotBypassLicenseGuardEvenWithARecordId()
    {
        Assert.Throws<InvalidOperationException>(() => TenantLicensePolicy.ValidateWrite("sys_osclients",
            new Microi.net.DiyTableRowParam { Id = "selected-row" }, new JObject { ["LicenseProductType"] = "Enterprise" }, byWhere: true));
        TenantLicensePolicy.ValidateWrite("sys_osclients", new Microi.net.DiyTableRowParam(), new JObject { ["ClientName"] = "普通配置" }, byWhere: true);
    }
}
