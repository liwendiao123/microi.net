using Dos.ORM;
using Microi.net;
using MySql.Data.MySqlClient;
using System.Reflection.Metadata;
using System.Reflection.PortableExecutable;

namespace Microi.Tests.Common;

public sealed class DefaultPoolConfigurationTests
{
    [Fact]
    public void PlatformMySqlHandshakeAvoidsThreadEnumerationAndKeepsSessionReset()
    {
        var session = MicroiORMExtensions.CreateDbSession(
            "Server=localhost;Database=fixture;User Id=test;Charset=utf8mb4;SslMode=Required", DatabaseType.MySql);
        var snapshot = session.Db.GetConnectionPoolSnapshot();
        Assert.Equal("MySqlConnector", snapshot.Provider);
        Assert.True(snapshot.CanReset);
        Assert.Equal(100, snapshot.EffectiveAdmissionLimit);
        using var connection = session.Db.CreateConnection();
        var settings = new MySqlConnectionStringBuilder(connection.ConnectionString);
        Assert.True(settings.ConnectionReset);
        Assert.Equal(MySqlSslMode.Required, settings.SslMode);
        Assert.False(settings.AllowPublicKeyRetrieval);
        // 对实际加载的驱动二进制核对，不以提供商名称或新版本号推断握手已修复。
        Assert.True(ReferencesProcessThreads(typeof(MySqlConnection).Assembly.Location));
        Assert.False(ReferencesProcessThreads(connection.GetType().Assembly.Location));
    }

    private static bool ReferencesProcessThreads(string assembly)
    {
        using var file = File.OpenRead(assembly);
        using var pe = new PEReader(file);
        var metadata = pe.GetMetadataReader();
        foreach (var handle in metadata.MemberReferences)
        {
            var member = metadata.GetMemberReference(handle);
            if (!metadata.StringComparer.Equals(member.Name, "get_Threads") || member.Parent.Kind != HandleKind.TypeReference) continue;
            var type = metadata.GetTypeReference((TypeReferenceHandle)member.Parent);
            if (metadata.StringComparer.Equals(type.Name, "Process") && metadata.StringComparer.Equals(type.Namespace, "System.Diagnostics")) return true;
        }
        return false;
    }

    [Theory]
    [InlineData("Charset=latin1")]
    [InlineData("UseCompression=false")]
    [InlineData("Server=first,second")]
    [InlineData("SslCa=fixture.pem;SslMode=VerifyFull")]
    public void DriverSpecificOptionsKeepTheirOriginalProvider(string option)
    {
        var session = MicroiORMExtensions.CreateDbSession("Server=localhost;Database=fixture;" + option, DatabaseType.MySql);
        using var connection = session.Db.CreateConnection();
        Assert.IsType<MySqlConnection>(connection);
    }

    [Fact]
    public void PoolIdentityDoesNotAllocatePerBorrowAndCredentialsSelectAnotherPool()
    {
        var db = MicroiORMExtensions.CreateDbSession("Server=localhost;User ID=fixture;Password=first", DatabaseType.MySql).Db;
        var id = db.ConnectionPoolId;
        var before = GC.GetAllocatedBytesForCurrentThread();
        for (var i = 0; i < 1000; i++) _ = db.ConnectionPoolId;
        var allocated = GC.GetAllocatedBytesForCurrentThread() - before;
        Assert.InRange(allocated, 0L, 256L);
        Assert.NotEqual(id, MicroiORMExtensions.CreateDbSession(
            "Server=localhost;User ID=fixture;Password=rotated", DatabaseType.MySql).Db.ConnectionPoolId);
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public void BothDriversPrepareExistingOrmParameterTypes(bool legacy)
    {
        var session = MicroiORMExtensions.CreateDbSession("Server=localhost;Database=fixture" +
            (legacy ? ";UseCompression=false" : ""), DatabaseType.MySql);
        using var connection = session.Db.CreateConnection();
        using var command = connection.CreateCommand();
        command.CommandText = "SELECT @id,@blob,@text";
        void Add(string name, System.Data.DbType type, object value)
        {
            var parameter = command.CreateParameter();
            parameter.ParameterName = name;
            parameter.DbType = type;
            parameter.Value = value;
            command.Parameters.Add(parameter);
        }
        Add("@id", System.Data.DbType.Guid, Guid.NewGuid());
        Add("@blob", System.Data.DbType.Binary, new byte[3000]);
        Add("@text", System.Data.DbType.String, new string('文', 66000));
        session.Db.DbProvider.PrepareCommand(command);
        string TypeName(int index) => command.Parameters[index] switch
        {
            MySqlParameter p => p.MySqlDbType.ToString(),
            MySqlConnector.MySqlParameter p => p.MySqlDbType.ToString(),
            _ => throw new InvalidOperationException()
        };
        Assert.Equal("VarChar", TypeName(0));
        Assert.Equal(36, command.Parameters[0].Size);
        Assert.Equal("LongBlob", TypeName(1));
        Assert.Equal("LongText", TypeName(2));
    }

    [Fact]
    public void DefaultBusinessPool_IsBoundedAndDoesNotPreallocateConnections()
    {
        var db = MicroiORMExtensions.CreateDbSession(
            "Server=127.0.0.1;Database=pool-budget-test;User ID=test;Password=test", DatabaseType.MySql);
        var settings = new MySqlConnectionStringBuilder(db.Db.ConnectionString);
        Assert.Equal(100u, settings.MaximumPoolSize);
        Assert.Equal(0u, settings.MinimumPoolSize);
        Assert.Equal(300u, settings.ConnectionLifeTime);
        Assert.Equal(10u, settings.ConnectionTimeout);
    }

    [Fact]
    public void ExplicitPoolConfiguration_RemainsTheTenantFactSource()
    {
        var db = MicroiORMExtensions.CreateDbSession(
            "Server=127.0.0.1;Database=pool-budget-test;User ID=test;Password=test;"
            + "MaximumPoolSize=37;MinimumPoolSize=2;Connection Lifetime=120;Connection Timeout=4", DatabaseType.MySql);
        var settings = new MySqlConnectionStringBuilder(db.Db.ConnectionString);
        Assert.Equal(37u, settings.MaximumPoolSize);
        Assert.Equal(2u, settings.MinimumPoolSize);
        Assert.Equal(120u, settings.ConnectionLifeTime);
        Assert.Equal(4u, settings.ConnectionTimeout);
    }
}
