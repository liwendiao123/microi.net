using System;
using System.Collections.Generic;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using Dos.ORM;
using Newtonsoft.Json.Linq;

namespace Microi.net
{
    internal sealed class PublicResourceOffloadStateRow
    {
        public string StateKey;
        public string Revision;
        public string Receipt;
    }

    internal interface IPublicResourceOffloadStateStore
    {
        PublicResourceOffloadStateRow Read(string stateKey);
        IReadOnlyList<PublicResourceOffloadStateRow> List(CancellationToken cancellationToken);
        bool CompareExchange(string stateKey, string expectedRevision, string nextRevision, string receipt);
    }

    // Native-only durable authority. Receipt authentication remains the runtime's responsibility.
    // No Redis fallback or editable V8/table projection supplies authority here.
    internal sealed class PublicResourceOffloadDbStateStore : IPublicResourceOffloadStateStore
    {
        private const int MaximumRows = 2000;
        private const int MaximumReceiptBytes = 4 * 1024 * 1024;
        private const long MaximumListReceiptBytes = 32L * 1024 * 1024;
        private static readonly Regex KeyPattern = new Regex(
            @"\A(?:control:(?:scheduler-handoff|legacy-migration-v1|source-observation-v1)|(?:object|archive):[a-f0-9]{64}|app:[a-z0-9][a-z0-9_.-]{0,63}\|[a-z0-9][a-z0-9_.-]{0,199})\z",
            RegexOptions.CultureInvariant);
        private static readonly Regex RevisionPattern = new Regex(@"\A[a-f0-9]{32}\z", RegexOptions.CultureInvariant);
        private readonly DbSession primary;
        private readonly string owner;

        internal PublicResourceOffloadDbStateStore(OsClientSecret client, string owner)
        {
            if (client?.Db == null || string.IsNullOrWhiteSpace(owner) || owner.Length > 64
                || !string.Equals(owner, owner.Trim(), StringComparison.Ordinal)
                || !string.Equals(client.OsClient, owner, StringComparison.OrdinalIgnoreCase)
                || !string.Equals(OsClientDefault.OsClient, owner, StringComparison.OrdinalIgnoreCase))
                throw new InvalidOperationException("OffloadDurableOwnerRequired");
            primary = client.Db;
            this.owner = owner.ToLowerInvariant();
        }

        public PublicResourceOffloadStateRow Read(string stateKey)
        {
            ValidateKey(stateKey);
            try
            {
                var rows = JArray.FromObject(primary.FromSql(
                    "SELECT Id,Owner,StateKey,Revision,Receipt FROM mci_file_offload_state WHERE Id=@id AND Owner=@owner")
                    .AddInParameter("@id", Id(stateKey)).AddInParameter("@owner", owner)
                    .SetCommandTimeout(5).ToArray());
                if (rows.Count == 0) return null;
                if (rows.Count != 1) throw new InvalidOperationException("OffloadDurableDuplicate");
                return ParseRow(rows[0], stateKey);
            }
            catch { throw new InvalidOperationException("OffloadDurableReadFailed"); }
        }

        public IReadOnlyList<PublicResourceOffloadStateRow> List(CancellationToken cancellationToken)
        {
            try
            {
                cancellationToken.ThrowIfCancellationRequested();
                // SqlSection.ToPageList hard-codes LIMIT; use the actual provider's
                // paging compiler instead. The first query never projects Receipt.
                const string table = "mci_file_offload_state";
                var query = primary.From(table)
                    .Select(new Field("Id", table), new Field("Owner", table),
                        new Field("StateKey", table), new Field("Revision", table))
                    .Where(new Field("Owner", table) == owner).OrderBy(new Field("Id", table).Asc);
                var bounded = primary.Db.DbProvider.CreatePageFromSection(query, 1, MaximumRows + 1);
                var command = primary.FromSql(bounded.SqlString);
                foreach (var parameter in bounded.Parameters)
                    command.AddInParameter(parameter.ParameterName, parameter.ParameterValue);
                cancellationToken.ThrowIfCancellationRequested();
                var rows = JArray.FromObject(command.SetCommandTimeout(5).ToArray());
                cancellationToken.ThrowIfCancellationRequested();
                if (rows.Count > MaximumRows) throw new InvalidOperationException("OffloadDurableCapacityExceeded");
                var result = new List<PublicResourceOffloadStateRow>();
                var seen = new HashSet<string>(StringComparer.Ordinal);
                var identities = new List<PublicResourceOffloadStateRow>();
                foreach (var row in rows)
                {
                    cancellationToken.ThrowIfCancellationRequested();
                    var identity = ParseIdentity(row, null);
                    if (!seen.Add(identity.StateKey)) throw new InvalidOperationException("OffloadDurableDuplicate");
                    identities.Add(identity);
                }
                long receiptBytes = 0;
                foreach (var identity in identities)
                {
                    // Each Read is independently bounded to a single native identity
                    // and <=4 MiB receipt. A changed/deleted row fails the whole scan.
                    cancellationToken.ThrowIfCancellationRequested();
                    var item = Read(identity.StateKey);
                    cancellationToken.ThrowIfCancellationRequested();
                    if (item == null || item.Revision != identity.Revision)
                        throw new InvalidOperationException("OffloadDurableListChanged");
                    receiptBytes = checked(receiptBytes + Encoding.UTF8.GetByteCount(item.Receipt));
                    if (receiptBytes > MaximumListReceiptBytes)
                        throw new InvalidOperationException("OffloadDurableReceiptBudgetExceeded");
                    result.Add(item);
                }
                return result;
            }
            catch (OperationCanceledException) { throw; }
            catch { throw new InvalidOperationException("OffloadDurableListFailed"); }
        }

        public bool CompareExchange(string stateKey, string expectedRevision, string nextRevision, string receipt)
        {
            ValidateKey(stateKey); ValidateRevision(nextRevision);
            if (!string.IsNullOrEmpty(expectedRevision)) ValidateRevision(expectedRevision);
            if (nextRevision == expectedRevision || string.IsNullOrEmpty(receipt)
                || Encoding.UTF8.GetByteCount(receipt) > MaximumReceiptBytes)
                throw new InvalidOperationException("OffloadDurableWriteInvalid");
            var creating = string.IsNullOrEmpty(expectedRevision);
            try
            {
                var sql = creating
                    ? "INSERT INTO mci_file_offload_state (Id,Owner,StateKey,Revision,Receipt) VALUES (@id,@owner,@key,@next,@receipt)"
                    : "UPDATE mci_file_offload_state SET Revision=@next,Receipt=@receipt WHERE Id=@id AND Owner=@owner AND StateKey=@key AND Revision=@expected";
                var command = primary.FromSql(sql).AddInParameter("@id", Id(stateKey))
                    .AddInParameter("@owner", owner).AddInParameter("@key", stateKey)
                    .AddInParameter("@next", nextRevision).AddInParameter("@receipt", receipt);
                if (!creating) command.AddInParameter("@expected", expectedRevision);
                var affected = command.SetCommandTimeout(5).ExecuteNonQuery();
                if (affected == 0) return false;
                // Even acknowledged writes are read back; never equate an ACK with persisted state.
            }
            catch
            {
                // Ambiguous result, duplicate INSERT, or timeout: one read only, never a blind second write.
                return Matches(Read(stateKey), nextRevision, receipt);
            }
            return Matches(Read(stateKey), nextRevision, receipt);
        }

        private PublicResourceOffloadStateRow ParseRow(JToken row, string expectedKey)
        {
            var result = ParseIdentity(row, expectedKey);
            var receipt = row.Value<string>("Receipt");
            if (string.IsNullOrEmpty(receipt) || Encoding.UTF8.GetByteCount(receipt) > MaximumReceiptBytes)
                throw new InvalidOperationException("OffloadDurableRowInvalid");
            result.Receipt = receipt;
            return result;
        }

        private PublicResourceOffloadStateRow ParseIdentity(JToken row, string expectedKey)
        {
            var key = row.Value<string>("StateKey"); ValidateKey(key);
            var revision = row.Value<string>("Revision"); ValidateRevision(revision);
            if (!string.Equals(row.Value<string>("Owner"), owner, StringComparison.Ordinal)
                || !string.Equals(row.Value<string>("Id"), Id(key), StringComparison.Ordinal)
                || expectedKey != null && !string.Equals(key, expectedKey, StringComparison.Ordinal))
                throw new InvalidOperationException("OffloadDurableRowInvalid");
            return new PublicResourceOffloadStateRow { StateKey = key, Revision = revision };
        }

        private static bool Matches(PublicResourceOffloadStateRow row, string revision, string receipt) =>
            row != null && string.Equals(row.Revision, revision, StringComparison.Ordinal)
            && string.Equals(row.Receipt, receipt, StringComparison.Ordinal);
        private static void ValidateKey(string key)
        {
            if (key == null || !KeyPattern.IsMatch(key)) throw new InvalidOperationException("OffloadDurableKeyInvalid");
        }
        private static void ValidateRevision(string revision)
        {
            if (revision == null || !RevisionPattern.IsMatch(revision)) throw new InvalidOperationException("OffloadDurableRevisionInvalid");
        }
        private string Id(string key)
        {
            using var hash = SHA256.Create();
            return BitConverter.ToString(hash.ComputeHash(Encoding.UTF8.GetBytes(owner + "|" + key)))
                .Replace("-", "").ToLowerInvariant().Substring(0, 32);
        }
    }
}
