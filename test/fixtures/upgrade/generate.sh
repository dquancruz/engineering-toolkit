#!/usr/bin/env bash
# Creates a filled project with a published release of engkit.  usage: <engkit bin> <project dir> <version> <lang>
set -euo pipefail
engkit="$1"; dir="$2"; version="$3"; lang="$4"
rm -rf "$dir"; mkdir -p "$dir"; cd "$dir"
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1
git init -q -b main
e() { "$engkit" "$@" </dev/null; }
profiles=base,agent,legacy; extra=()
if [ "$version" != 0.6.0 ]; then profiles=base,agent,rebuild; extra=(--with strangler,data); fi
e --lang "$lang" init --profile "$profiles" "${extra[@]}" --owner "Jane Doe" --yes
mkdir -p src
printf 'function lateFee(days) {\n  if (days > 30) return invoice.total * 0.05;\n  return 0;\n}\n' > src/fee.txt
e new adr "Use PostgreSQL" --owner "Jane Doe"
e adr accept ADR-0001
e new pendiente "Confirm the retention period" --owner "Jane Doe"
sources=$(node -p 'const c=require("./.engkit.json"); c.sources?.doc ?? c.legacy.sources')
cat >> "$sources" <<'MD'

### F-01: Billing manager

- type: person
- obtained_by: Jane Doe
- obtained_on: 2026-03-09
- method: interview
MD
e new rn "Late fee after 30 days" --area billing --owner "Jane Doe"
rule=$(echo docs/*/RN-0001*.md)
e evidence add RN-0001 self:src/fee.txt:1-4
sed -i 's/^status: draft$/status: confirmed/' "$rule"
e new pa "Fee on day 31" --rule RN-0001 --source F-01 --owner "Jane Doe"
e new defecto "Fee ignores holidays" --rule RN-0001 --question P-01 --owner "Jane Doe"
if [ "$version" != 0.6.0 ]; then
  cat > reqs.yaml <<'YAML'
requirements:
  - category: performance
    title: Invoice search
    status: confirmed
    measure: p95 latency
    target: <= 300 ms
    verify: PA-0001
    source: F-01
  - category: users
    title: No users requirement
    status: not-applicable
    reason: a test project
  - category: sensitive-data
    title: No sensitive-data requirement
    status: not-applicable
    reason: a test project
  - category: availability
    title: No availability requirement
    status: not-applicable
    reason: a test project
  - category: integrations
    title: No integrations requirement
    status: not-applicable
    reason: a test project
  - category: maintenance
    title: No maintenance requirement
    status: not-applicable
    reason: a test project
constraints:
  - kind: region
    title: Deployment region
    value: eu-west-1
    decided_by: Legal
    origin: [ADR-0001]
YAML
  e requirements --from reqs.yaml --owner "Jane Doe"; rm reqs.yaml
  e new slice "Invoices" --rule RN-0001 --test PA-0001 --owner "Jane Doe"
  sed -i 's/^done: \[\]$/done:\n  - text: The agreed cases pass\n    verify: PA-0001/' docs/rebuild/slices/SL-01-*.md
  e testplan
  node -e 'const fs=require("fs");const c=JSON.parse(fs.readFileSync(".engkit.json"));c.ai={enabled:true,model:"claude-sonnet-5-5",language:"auto",baseBranch:"main"};c.branch={requireTicket:true};fs.writeFileSync(".engkit.json",JSON.stringify(c,null,2)+"\n")'
  node --input-type=module -e 'const base=process.argv[1];const m=await import(base+"/dist/ai/baseline.js");m.writeBaseline(".",[{fingerprint:m.fingerprint("src/fee.txt","secret assignment","example-value"),file:"src/fee.txt",rule:"secret assignment",reason:"a fake value of the tests"}])' "$(dirname "$(dirname "$(readlink -f "$engkit")")")"
fi
e index
git add -A
git -c user.name="Jane Doe" -c user.email=jane@example.com -c commit.gpgsign=false commit -qm "docs: project made with engkit $version"
echo "--- check $version"; "$engkit" check || echo "check exit $?"
