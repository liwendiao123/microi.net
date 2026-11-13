using Microi.net;
using Newtonsoft.Json.Linq;

public sealed class PasswordReceiptIndexPolicyTests
{
    private static JObject Row() => new() { ["IndexName"]="ux_request",["ColumnName"]="RequestId",["Ordinal"]=1,
        ["IsUnique"]=true,["IsValid"]=true,["IsFull"]=true };
    [Fact] public void FullSingleColumnUniqueIsAccepted() => Assert.True(PasswordReceiptIndexPolicy.HasFullRequestUnique(new JArray(Row())));
    [Theory]
    [InlineData("IsUnique")][InlineData("IsValid")][InlineData("IsFull")]
    public void NonuniqueDisabledOrPartialCannotAdmitPasswordMutation(string flag)
    { var row=Row();row[flag]=false;Assert.False(PasswordReceiptIndexPolicy.HasFullRequestUnique(new JArray(row))); }
    [Theory]
    [InlineData("IndexName")][InlineData("ColumnName")][InlineData("Ordinal")][InlineData("IsUnique")][InlineData("IsValid")][InlineData("IsFull")]
    public void MissingEvidenceIsRejected(string field)
    { var row=Row();row.Remove(field);Assert.False(PasswordReceiptIndexPolicy.HasFullRequestUnique(new JArray(row))); }
    [Fact] public void CompositeUniqueDoesNotProtectRequestIdAlone()
    { var second=Row();second["ColumnName"]="UserId";second["Ordinal"]=2;Assert.False(PasswordReceiptIndexPolicy.HasFullRequestUnique(new JArray(Row(),second))); }
    [Fact] public void DriverIntegerFlagsAndOracleDecimalOrdinalAreSupported()
    { var row=Row();row["IsUnique"]=1;row["IsValid"]=1;row["IsFull"]=1;row["Ordinal"]=new JValue(1m);Assert.True(PasswordReceiptIndexPolicy.HasFullRequestUnique(new JArray(row))); }
    [Fact] public void ClientLikeStringOrFractionEvidenceCannotPass()
    { var row=Row();row["IsUnique"]="true";Assert.False(PasswordReceiptIndexPolicy.HasFullRequestUnique(new JArray(row)));
      row=Row();row["Ordinal"]=new JValue(1.1m);Assert.False(PasswordReceiptIndexPolicy.HasFullRequestUnique(new JArray(row))); }
    [Fact] public void AnotherFullUniqueMayCoexistWithNonUniqueIndexes()
    { var other=Row();other["IndexName"]="ordinary";other["IsUnique"]=false;Assert.True(PasswordReceiptIndexPolicy.HasFullRequestUnique(new JArray(other,Row()))); }
}
