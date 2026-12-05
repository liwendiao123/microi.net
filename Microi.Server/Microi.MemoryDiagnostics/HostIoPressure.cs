using System.Globalization;

namespace Microi.MemoryDiagnostics;

internal static class HostIoPressure
{
    internal static bool IsHigh()
    {
        if (!OperatingSystem.IsLinux()) return false;
        try { return IsHigh(File.ReadAllText("/proc/pressure/io")); }
        catch (IOException) { return false; }
        catch (UnauthorizedAccessException) { return false; }
    }

    internal static bool IsHigh(string value)
    {
        foreach (var line in value.AsSpan().EnumerateLines())
        {
            const string prefix = "full avg10=";
            if (!line.StartsWith(prefix, StringComparison.Ordinal)) continue;
            var field = line[prefix.Length..];
            var space = field.IndexOf(' ');
            if (space >= 0) field = field[..space];
            return double.TryParse(field, NumberStyles.AllowDecimalPoint, CultureInfo.InvariantCulture, out var percent)
                && percent >= 10 && percent <= 100;
        }
        return false;
    }
}
