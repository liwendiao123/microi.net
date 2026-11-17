using Dos.ORM.SeedConversion;

namespace Dos.ORM.Tests.SeedConversion;

public sealed class MySqlSeedRowFormatTests
{
    [Theory]
    [InlineData("DYNAMIC")]
    [InlineData("COMPACT")]
    [InlineData("REDUNDANT")]
    [InlineData("COMPRESSED")]
    [InlineData("DEFAULT")]
    public void StorageLayoutDoesNotBlockPortableSchemaConversion(string format)
    {
        var sql = "CREATE TABLE `claim` (`Id` varchar(36) NOT NULL,PRIMARY KEY (`Id`)) "
            + "ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 ROW_FORMAT=" + format + ";"
            + "INSERT INTO `claim` (`Id`) VALUES ('retained');";
        foreach (var target in Enum.GetValues<SeedDatabaseTarget>())
        {
            var output = new StringWriter();
            var converted = DatabaseSeedConverter.ConvertMySql57(new StringReader(sql), output, target);
            Assert.Equal(1, converted.TableCount);
            Assert.Equal(1, converted.RowCount);
            Assert.Contains("retained", output.ToString());
            Assert.DoesNotContain("ROW_FORMAT", output.ToString());
        }
    }

    [Theory]
    [InlineData("ROW_FORMAT=UNKNOWN")]
    [InlineData("ROW_FORMAT")]
    [InlineData("ROW_FORMAT=DYNAMIC DATA_DIRECTORY='/outside'")]
    public void UnknownStorageOptionsStillFailClosed(string options) =>
        Assert.Throws<SeedConversionException>(() => DatabaseSeedConverter.ConvertMySql57(
            new StringReader("CREATE TABLE `claim` (`Id` int) ENGINE=InnoDB " + options + ";"),
            new StringWriter(), SeedDatabaseTarget.PostgreSql17));
}
