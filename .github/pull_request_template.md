<!-- Title: <type>(<area>): <imperative summary>, e.g. fix(orders): block handover without a final total -->

Closes #

## What and why

## Call path

## Verification

One of these, the one for the [task class](https://github.com/ttran1410/metsanilo-platform/blob/main/docs/engineering/workflow.md#task-classes):

- [ ] `npm run verify:quick`
- [ ] `npm run verify` (behavior changes)
- [ ] `npm run verify:release -- origin/main` (schema, migrations, operator scripts)

And always:

- [ ] `npm run verify:github` is green

Not verified:

## Migration and release

None / additive / expand-contract step. Operator notes:

## Docs

Updated: / None needed because:

## Assumptions and open questions
