# Demo part 1: the queue, one real run of two shipments, what it left for a person.
# Record from the repo root: VHS_NO_SANDBOX=true vhs scripts/demo/01-run.tape
# The wait while the model works is hidden; the summary line shows how long it took.
Output "/tmp/srec/seg/01-run.mp4"
Set Shell bash
Set FontFamily "DejaVu Sans Mono"
Set FontSize 24
Set Width 1920
Set Height 1080
Set Padding 40
Set Theme "GitHub Dark"
Set TypingSpeed 25ms

Hide
Type "test -f .demo-env && source .demo-env; rm -f outbox/*.json; clear"
Enter
Sleep 1s
Show

Type "# This morning's exception queue (synthetic data)"
Enter
Type "node scripts/demo/queue.ts"
Enter
Sleep 6s
Type "clear"
Enter
Type "# Triage two of them. Each shipment is one agent run and one conversation in Sentry."
Enter
Type "TRIAGE_RELEASE=triage@3.0.0-demo npm run -s triage -- SHP-700666 SHP-700814"
Enter
Sleep 3s
Hide
Wait+Screen@300s /tokens, \d+s/
Sleep 1s
Show
Sleep 7s
Type "clear"
Enter
Type "# What it left for a person: tickets and a draft. Nothing was sent."
Enter
Type "node scripts/demo/outbox.ts"
Enter
Sleep 12s
