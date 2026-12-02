# Security in AWS CDK

Defaults to start from when a stack is written or reviewed. Check the [AWS CDK documentation](https://docs.aws.amazon.com/cdk/v2/guide/home.html) for the version in use: property names change between releases.

## IAM

- Prefer the `grant*` methods (`bucket.grantRead(fn)`) over hand-written statements.
- No `*` in actions or resources without a written reason.
- One role per function or service, never a shared one.
- Read the permission changes in `cdk diff` before approving a deployment.

## Storage

```ts
new s3.Bucket(this, "Data", {
  blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
  encryption: s3.BucketEncryption.S3_MANAGED, // KMS for sensitive data
  enforceSSL: true,
  versioned: true,
});
```

- Choose `removalPolicy` on purpose for every stateful resource: data must not disappear with a stack by accident.

## Secrets

- Do not put values in `environment`, context or code: they end up in the template.
- Create or import them in Secrets Manager (or SSM Parameter Store) and `grantRead` the function that needs them; the code reads the value at run time.

## Network

- Databases in private subnets, without public access.
- Security groups open only the ports used, from the groups that need them; no `0.0.0.0/0` into anything but a public entry point.

## Audit and automatic checks

- CloudTrail on for the account (usually once, not per stack).
- [cdk-nag](https://github.com/cdklabs/cdk-nag) in CI, so a rule violation fails the build. Every suppression carries its reason.
- Snapshot or assertion tests for the properties above, so a refactor cannot drop them silently.

## Before deploying

- [ ] `cdk diff` was read, IAM and security group changes included
- [ ] No wildcard permission without a reason
- [ ] No public bucket, database or port that was not intended
- [ ] No secret value in the synthesized template (`cdk synth`)
