using System;

namespace Microi.net
{
    internal static class DeploymentBrand
    {
        internal static string PowerBy { get; } = Normalize(Environment.GetEnvironmentVariable("PowerBy"));

        internal static string Normalize(string value) => value == "cswork" ? "cswork" : string.Empty;

        internal static string LicenseServerUrl(string powerBy) => Normalize(powerBy) == "cswork"
            ? "https://api.chongstech.com"
            : "https://api.microi.net";
    }
}
