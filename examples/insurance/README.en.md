# Synthetic CSV examples for the insurance platform

[中文版](README.md)

These files are only for the `0.2.0-draft.0` simulated integration release. Every organization, person, serial number, inspection result, service contract and insurance product is synthetic; none is a real entity or commercial instrument.

## Import procedure

1. In **Insurance Platform → Import Center**, select a resource and download its blank template, or start from the matching file in this directory.
2. Follow `import_order` in `manifest.json` to satisfy references. `assets.csv` also requires the registered simulated connector device `sim-dji-m30-01`; replace it with a simulated device ID that exists in your environment when necessary.
3. Separate array values with `|`. Use JSON objects for `specifications` and `readings`, and a JSON array for `entitlements`. Files use UTF-8. Quote fields containing commas or JSON, and escape a double quote inside a quoted field as two double quotes.
4. Enter the current responsible-operator ID and select **Preview and validate**. **Formally import validated content** becomes available only when that exact content is unchanged and the entire batch is `VALIDATED`.
5. Formal import reports row-level results. `PARTIAL` means partial success and `FAILED` means failure. Correct errors and import again with non-conflicting new IDs; a validation batch is not evidence that records were stored.

## Field contract

Required fields, enumerations and request structures are defined in `ousif-protocol-spec/schemas/insurance-platform.schema.json`; `manifest.json` maps each resource to its definition. The console accepts at most 1 MB and 1–500 rows per batch. The server validates again regardless of browser checks.

Never put passwords, tokens, private keys, identity-card numbers, financial accounts, precise personal trajectories, real policies or unauthorized commercial material in CSV files. `DECLARED` records a declaration. Even `VERIFIED` only refers to cited external verification evidence; it is not a qualification or certification issued by OUSIF.
