# Committed runtime draft-state regression

This fixture executes the real `SourceSnapshot`, `ResolveBoundRuntimeAsync`, `PrepareAsync`, signed durable state and public revocation code. Only metadata I/O, locks, providers, Redis and HTTP are in-memory fakes. No credentials, tenant connections, source object downloads or production writes are permitted.

Use the existing `NativePublicResourceRegression/run.ps1` runner with `-FixtureDirectory` pointing here and `-SourceRoot` pointing to the assembled 877 + unified 54 + this patch source. Do not run against bare 877: the fixture deliberately tests the shared-transfer integration as assembled. The runner supports the repository's existing `-OverlayRoot` when a complete merged Core overlay is prepared by the sole publisher.

Coverage includes Success → Changed on MicroService/Web/UniApp with unchanged revision/URL/target prefix, actual Ready health refresh with zero source opens, zero provider reads, zero PUTs and zero revocations. It rejects private/deleted/unpublished/Legacy/Failed/Building, mismatched app/version/fence/prefix/hash, early or foreign MicroService projections, and proves actual resolver rejection plus worker-owned grant revocation on real permission/pointer/hash/storage drift.

For a red baseline, apply only the test seam and use the former `BuildStatus != "Success"` gates in both source snapshot and Web builder. The positive Changed cases must fail before the fix; never weaken expected assertions to obtain a baseline pass.

The preparation task was explicitly forbidden from compiling or running .NET. The fixture and standard xUnit cases are delivered but **not compiled or executed**. Node source/manifest validation is not a substitute for these runtime results. The sole publisher must run them before release and bind its receipt to final assembled hashes.
