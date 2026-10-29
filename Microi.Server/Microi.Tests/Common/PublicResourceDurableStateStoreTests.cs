using System.Data;
using System.Data.Common;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using Microi.net;
using Newtonsoft.Json.Linq;
using Xunit;

namespace Microi.Tests.Common;

[Collection("TenantContextGlobal")]
public sealed class PublicResourceDurableStateStoreTests
{
    private const string Owner = "offload-durable-test-owner";
    private const string Key = "app:itdos|three-demo";
    private static readonly string First = new('a', 32);
    private static readonly string Second = new('b', 32);

    [Fact]
    public void Constructor_RejectsOtherStorageOwnerBeforeIo()
    {
        using var f = new StoreFixture();
        Assert.Throws<InvalidOperationException>(() => new PublicResourceOffloadDbStateStore(f.Db.Client, "other"));
        Assert.Equal(0, f.Db.Reads); Assert.Equal(0, f.Db.Writes);
    }

    [Fact]
    public void Keys_AcceptOnlyNativeIdentityAndExactSchedulerControlKey()
    {
        using var f = new StoreFixture();
        foreach (var key in new[] { Key, "object:" + new string('a', 64), "control:scheduler-handoff" })
            Assert.Null(f.Store.Read(key));
        foreach (var key in new[] { "https://source.test/a?signature=x", "control:other", "app:ITDOS|demo", "app:x|../x", "object:abc", "app:a|b' OR 1=1", "" })
            Assert.Throws<InvalidOperationException>(() => f.Store.Read(key));
        Assert.Equal(3, f.Db.Reads); Assert.Equal(0, f.Db.ReadReplicaCalls);
    }

    [Fact]
    public void InitialInsert_UsesBoundOwnerHashTimeoutAndConfirmedReadback()
    {
        using var f = new StoreFixture();
        Assert.True(f.Store.CompareExchange(Key, null!, First, "opaque-native-signature"));
        Assert.Equal(1, f.Db.Writes); Assert.Equal(1, f.Db.Reads);
        var row = f.Store.Read(Key)!;
        Assert.Equal(Key, row.StateKey); Assert.Equal(First, row.Revision); Assert.Equal("opaque-native-signature", row.Receipt);
        Assert.Equal(0, f.Db.ReadReplicaCalls);
    }

    [Fact]
    public void Cas_StaleRevisionCannotOverwriteExistingReceipt()
    {
        using var f = new StoreFixture(); f.Seed(Key, First, "original");
        Assert.False(f.Store.CompareExchange(Key, new string('c', 32), Second, "attempt"));
        Assert.Equal(1, f.Db.Writes); Assert.Equal(0, f.Db.Reads);
        Assert.Equal("original", f.Store.Read(Key)!.Receipt);
    }

    [Fact]
    public void Cas_CurrentRevisionAdvancesAndConfirmsExactReceipt()
    {
        using var f = new StoreFixture(); f.Seed(Key, First, "old");
        Assert.True(f.Store.CompareExchange(Key, First, Second, "new-signed-disabled-state"));
        Assert.Equal(1, f.Db.Writes); Assert.Equal(1, f.Db.Reads);
        Assert.Equal(Second, f.Store.Read(Key)!.Revision);
    }

    [Fact]
    public void UnknownInsert_AfterCommitOnlyReadsBackAndNeverRepeatsWrite()
    {
        using var f = new StoreFixture(); f.ThrowAfterCommit = true;
        Assert.True(f.Store.CompareExchange(Key, null!, First, "committed"));
        Assert.Equal(1, f.Db.Writes); Assert.Equal(1, f.Db.Reads);
    }

    [Fact]
    public void UnknownInsert_BeforeCommitReturnsFalseAfterOneRead()
    {
        using var f = new StoreFixture(); f.ThrowBeforeCommit = true;
        Assert.False(f.Store.CompareExchange(Key, null!, First, "uncommitted"));
        Assert.Equal(1, f.Db.Writes); Assert.Equal(1, f.Db.Reads);
        Assert.Empty(f.Rows);
    }

    [Fact]
    public void UnknownUpdate_SameRevisionWithDifferentReceiptIsNotAcknowledged()
    {
        using var f = new StoreFixture(); f.Seed(Key, First, "old");
        f.ThrowAfterCommit = true; f.RewriteCommittedReceipt = "different";
        Assert.False(f.Store.CompareExchange(Key, First, Second, "expected"));
        Assert.Equal(1, f.Db.Writes); Assert.Equal(1, f.Db.Reads);
    }

    [Fact]
    public void ExistingInsert_RaceReadsWinnerAndDoesNotOverwrite()
    {
        using var f = new StoreFixture(); f.Seed(Key, First, "winner");
        Assert.False(f.Store.CompareExchange(Key, null!, Second, "loser"));
        Assert.Equal(1, f.Db.Writes); Assert.Equal(1, f.Db.Reads);
        Assert.Equal("winner", f.Store.Read(Key)!.Receipt);
    }

    [Fact]
    public void Read_RejectsMalformedOrWrongOwnerRowsWithoutFallback()
    {
        using var f = new StoreFixture(); f.Seed(Key, First, "opaque");
        f.OverrideRows = new[] { (JObject)f.Rows.Values.Single().DeepClone() };
        foreach (var field in new[] { "Owner", "Id", "StateKey", "Revision", "Receipt" })
        {
            var copy = (JObject)f.Rows.Values.Single().DeepClone(); copy[field] = field == "Receipt" ? "" : "invalid";
            f.OverrideRows = new[] { copy };
            Assert.Throws<InvalidOperationException>(() => f.Store.Read(Key));
        }
        Assert.Equal(0, f.Db.ReadReplicaCalls); Assert.Equal(0, f.Db.Writes);
    }

    [Fact]
    public void List_RejectsDuplicatesAndOverCapacityInsteadOfSilentlyOmittingRows()
    {
        using var f = new StoreFixture(); f.Seed(Key, First, "opaque");
        var row = f.Rows.Values.Single();
        f.OverrideRows = new[] { row, row };
        Assert.Throws<InvalidOperationException>(() => f.Store.List(CancellationToken.None));
        f.OverrideRows = Enumerable.Repeat(row, 2001).ToArray();
        Assert.Throws<InvalidOperationException>(() => f.Store.List(CancellationToken.None));
        Assert.Equal(0, f.ReceiptReads);
        f.OverrideRows = null;
        Assert.Single(f.Store.List(CancellationToken.None)); Assert.Equal(0, f.Db.ReadReplicaCalls);
    }

    [Fact]
    public void List_UsesActualProviderTop2001ForIdentityOnlyBeforeReadingReceipts()
    {
        using var f = new StoreFixture();
        for (var index = 0; index < 2010; index++) f.Seed("app:itdos|demo-" + index, First, "opaque");
        Assert.Throws<InvalidOperationException>(() => f.Store.List(CancellationToken.None));
        Assert.Equal(1, f.IdentityReads); Assert.Equal(2001, f.IdentityRowsReturned);
        Assert.Equal(0, f.ReceiptReads);
        Assert.Contains("TOP 2001", f.LastIdentitySql, StringComparison.OrdinalIgnoreCase);
        Assert.DoesNotContain("Receipt", f.LastIdentitySql, StringComparison.OrdinalIgnoreCase);
        Assert.DoesNotContain("LIMIT", f.LastIdentitySql, StringComparison.OrdinalIgnoreCase);
    }

    [Fact]
    public void List_EnforcesAggregateUtf8ReceiptBudgetAndReturnsNoPartialList()
    {
        using var f = new StoreFixture(); var receipt = new string('x', 4 * 1024 * 1024);
        for (var index = 0; index < 8; index++) f.Seed("app:itdos|demo-" + index, First, receipt);
        Assert.Equal(8, f.Store.List(CancellationToken.None).Count); // exact 32 MiB accepted
        f.ReceiptReads = 0;
        f.Seed("app:itdos|demo-8", First, receipt);
        Assert.Throws<InvalidOperationException>(() => f.Store.List(CancellationToken.None));
        Assert.Equal(9, f.ReceiptReads); Assert.Equal(0, f.Db.ReadReplicaCalls);
    }

    [Fact]
    public void List_ConcurrentRevisionChangeCannotReturnMixedSnapshot()
    {
        using var f = new StoreFixture(); f.Seed(Key, First, "old");
        f.AfterIdentityRead = () => f.Seed(Key, Second, "changed");
        Assert.Throws<InvalidOperationException>(() => f.Store.List(CancellationToken.None));
        Assert.Equal(1, f.IdentityReads); Assert.Equal(1, f.ReceiptReads);
    }

    [Fact]
    public void List_PreCancelledTokenStartsNoSql()
    {
        using var f = new StoreFixture(); using var cancellation = new CancellationTokenSource();
        cancellation.Cancel();
        var error = Assert.Throws<OperationCanceledException>(() => f.Store.List(cancellation.Token));
        Assert.Equal(cancellation.Token, error.CancellationToken);
        Assert.Equal(0, f.Db.Reads); Assert.Equal(0, f.Db.Writes);
    }

    [Fact]
    public void List_CancellationDuringIdentityQueryStartsNoReceiptRead()
    {
        using var f = new StoreFixture(); using var cancellation = new CancellationTokenSource();
        f.Seed(Key, First, "opaque"); f.AfterIdentityRead = cancellation.Cancel;
        Assert.Throws<OperationCanceledException>(() => f.Store.List(cancellation.Token));
        Assert.Equal(1, f.IdentityReads); Assert.Equal(0, f.ReceiptReads);
    }

    [Fact]
    public void List_CancellationDuringReceiptReadDoesNotStartTheNextRead()
    {
        using var f = new StoreFixture(); using var cancellation = new CancellationTokenSource();
        for (var index = 0; index < 20; index++) f.Seed("app:itdos|demo-" + index, First, "opaque");
        f.AfterReceiptRead = cancellation.Cancel;
        var error = Assert.Throws<OperationCanceledException>(() => f.Store.List(cancellation.Token));
        Assert.Equal(cancellation.Token, error.CancellationToken);
        Assert.Equal(1, f.IdentityReads); Assert.Equal(1, f.ReceiptReads);
        Assert.Equal(2, f.Db.Reads); Assert.Equal(0, f.Db.ReadReplicaCalls);
    }

    [Fact]
    public void InvalidRevisionAndOversizedReceiptCannotReachSql()
    {
        using var f = new StoreFixture();
        Assert.Throws<InvalidOperationException>(() => f.Store.CompareExchange(Key, null!, "not-a-revision", "receipt"));
        Assert.Throws<InvalidOperationException>(() => f.Store.CompareExchange(Key, First, First, "receipt"));
        Assert.Throws<InvalidOperationException>(() => f.Store.CompareExchange(Key, null!, First, new string('x', 4 * 1024 * 1024 + 1)));
        Assert.Equal(0, f.Db.Writes); Assert.Equal(0, f.Db.Reads);
    }

    [Fact]
    public void NewStoreInstance_RecoversDisabledAndHandoffReceiptFromPrimaryOnly()
    {
        using var f = new StoreFixture();
        Assert.True(f.Store.CompareExchange(Key, null!, First, "signed:Enabled=false;PublishedRuns=retained"));
        Assert.True(f.Store.CompareExchange("control:scheduler-handoff", null!, First, "signed:SchedulerOwnsPump"));
        var restarted = new PublicResourceOffloadDbStateStore(f.Db.Client, Owner);
        Assert.Equal("signed:Enabled=false;PublishedRuns=retained", restarted.Read(Key)!.Receipt);
        Assert.Equal("signed:SchedulerOwnsPump", restarted.Read("control:scheduler-handoff")!.Receipt);
        f.Rows.Clear(); Assert.Null(restarted.Read(Key)); // no resurrection from process/cache state
        Assert.Equal(0, f.Db.ReadReplicaCalls);
    }

    [Fact]
    public async Task AliasLedger_UsesOnlyExistingParentKeyAndUnknownCommitReadback()
    {
        using var f = new StoreFixture();
        const string parent = "control:source-observation-v1";
        var source = PublicResourceAliasCollectionTests.Binding;
        var observation = new JObject { ["ConfiguredSourceBinding"] = source, ["ObservedSinceUtc"] = 1L };
        Assert.True(f.Store.CompareExchange(parent, null!, First, observation.ToString()));
        var revision = First; f.ThrowAfterCommit = true;
        PublicResourceOffloadRuntime.PrepareCloudAliasLedger(observation, source, new string('b',64), new[] {"static.example.com"});
        var result = await PublicResourceOffloadRuntime.RefreshCloudAliasBatchAsync(new[] {"static.example.com"}, source,
            PublicResourceAliasCollectionTests.Endpoint, PublicResourceAliasCollectionTests.Bucket, null,
            (key,ct) => Task.FromResult(PublicResourceOffloadRuntime.ReadCloudAliasLedgerNode(observation,key)),
            (key,state,ct) => {
                PublicResourceOffloadRuntime.WriteCloudAliasLedgerNode(observation,key,state);
                var next = Guid.NewGuid().ToString("N");
                Assert.True(f.Store.CompareExchange(parent,revision,next,observation.ToString()));
                revision=next; return Task.CompletedTask;
            },
            (action,args,ct) => Task.FromResult(action=="DescribeUserDomains"
                ? PublicResourceAliasCollectionTests.Domains(args["DomainName"]) : PublicResourceAliasCollectionTests.Configs()),
            () => DateTimeOffset.Parse("2026-10-29T01:00:00Z"),CancellationToken.None);
        Assert.Single((JArray)result["Mappings"]);
        Assert.Equal(4,f.Db.Writes); // initial row, cursor, pending, final: unknown results never retry
        var restarted = new PublicResourceOffloadDbStateStore(f.Db.Client,Owner);
        var row = Assert.Single(restarted.List(CancellationToken.None));
        Assert.Equal(parent,row.StateKey); Assert.Equal(revision,row.Revision);
        var restored = JObject.Parse(row.Receipt);
        Assert.Equal(1L,restored.Value<long>("ObservedSinceUtc"));
        Assert.Equal("Verified",PublicResourceOffloadRuntime.ReadCloudAliasLedgerNode(restored,
            "alias:"+GenericPublicResourcePlanner.Digest("static.example.com"))!.Value<string>("State"));
        Assert.Equal(0,f.Db.ReadReplicaCalls);
    }

    private sealed class StoreFixture : IDisposable
    {
        public OffloadPrimaryFixture Db { get; } = new(Owner);
        public PublicResourceOffloadDbStateStore Store { get; }
        public Dictionary<string, JObject> Rows { get; } = new();
        public JObject[]? OverrideRows;
        public bool ThrowBeforeCommit, ThrowAfterCommit;
        public string? RewriteCommittedReceipt;
        public string? LastIdentitySql;
        public int IdentityReads, IdentityRowsReturned, ReceiptReads;
        public Action? AfterIdentityRead, AfterReceiptRead;

        public StoreFixture()
        {
            Store = new PublicResourceOffloadDbStateStore(Db.Client, Owner);
            Db.Read = Read; Db.Write = Write;
        }
        public void Seed(string key, string revision, string receipt) => Rows[Id(key)] = new JObject
        { ["Id"] = Id(key), ["Owner"] = Owner, ["StateKey"] = key, ["Revision"] = revision, ["Receipt"] = receipt };
        private static string Id(string key) => Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(Owner + "|" + key))).ToLowerInvariant()[..32];
        private static string P(DbCommand command, string name) => (string)command.Parameters[name].Value!;
        private static void CheckCommand(DbCommand command)
        {
            Assert.Equal(5, command.CommandTimeout);
            Assert.Contains(command.Parameters.Cast<DbParameter>(), parameter => Equals(parameter.Value, Owner));
            Assert.DoesNotContain(Owner, command.CommandText);
        }
        private DbDataReader Read(DbCommand command)
        {
            CheckCommand(command);
            var isIdentityPage = !command.CommandText.Contains("Receipt", StringComparison.OrdinalIgnoreCase);
            var selected = OverrideRows ?? Rows.Values.Where(row => !command.Parameters.Contains("@id") || row.Value<string>("Id") == P(command, "@id")).ToArray();
            var table = new DataTable(); foreach (var name in new[] { "Id", "Owner", "StateKey", "Revision" }) table.Columns.Add(name);
            if (isIdentityPage)
            {
                // This is the SQL emitted by the actual Dos.ORM SqlServer provider,
                // not a test-only paging implementation or caller-side Take().
                Assert.Contains("TOP 2001", command.CommandText, StringComparison.OrdinalIgnoreCase);
                Assert.Contains("mci_file_offload_state", command.CommandText, StringComparison.OrdinalIgnoreCase);
                Assert.Contains("ORDER BY", command.CommandText, StringComparison.OrdinalIgnoreCase);
                Assert.Single(command.Parameters.Cast<DbParameter>());
                IdentityReads++; LastIdentitySql = command.CommandText;
                selected = selected.Take(2001).ToArray(); IdentityRowsReturned = selected.Length;
            }
            else
            {
                Assert.Equal("SELECT Id,Owner,StateKey,Revision,Receipt FROM mci_file_offload_state WHERE Id=@id AND Owner=@owner", command.CommandText);
                ReceiptReads++; table.Columns.Add("Receipt");
            }
            foreach (var row in selected)
                if (isIdentityPage) table.Rows.Add(row["Id"], row["Owner"], row["StateKey"], row["Revision"]);
                else table.Rows.Add(row["Id"], row["Owner"], row["StateKey"], row["Revision"], row["Receipt"]);
            if (isIdentityPage) AfterIdentityRead?.Invoke();
            else AfterReceiptRead?.Invoke();
            return table.CreateDataReader();
        }
        private int Write(DbCommand command)
        {
            CheckCommand(command); var key = P(command, "@key"); var id = P(command, "@id"); Assert.Equal(Id(key), id);
            Assert.DoesNotContain(key, command.CommandText); Assert.DoesNotContain(P(command, "@receipt"), command.CommandText);
            if (ThrowBeforeCommit) throw new InvalidOperationException("Provider lost ACK before commit");
            if (command.CommandText.StartsWith("INSERT INTO", StringComparison.Ordinal))
            { if (Rows.ContainsKey(id)) throw new InvalidOperationException("Duplicate primary key"); }
            else
            {
                Assert.Equal("UPDATE mci_file_offload_state SET Revision=@next,Receipt=@receipt WHERE Id=@id AND Owner=@owner AND StateKey=@key AND Revision=@expected", command.CommandText);
                if (!Rows.TryGetValue(id, out var row) || row.Value<string>("Revision") != P(command, "@expected")) return 0;
            }
            Seed(key, P(command, "@next"), RewriteCommittedReceipt ?? P(command, "@receipt"));
            if (ThrowAfterCommit) throw new InvalidOperationException("Provider lost ACK after commit");
            return 1;
        }
        public void Dispose() => Db.Dispose();
    }
}
