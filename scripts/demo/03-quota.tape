# Demo part 3: the day the daily quota ran out, as Sentry recorded it.
# Record from the repo root: VHS_NO_SANDBOX=true vhs scripts/demo/03-quota.tape
Output "/tmp/srec/seg/03-quota.mp4"
Set Shell bash
Set FontFamily "DejaVu Sans Mono"
Set FontSize 21
Set Width 1920
Set Height 1080
Set Padding 40
Set Theme "GitHub Dark"
Set TypingSpeed 22ms

Hide
Type "test -f .demo-env && source .demo-env; P=furkangurbuz/shipment-triage-agent; clear"
Enter
Sleep 1s
Show

Type "# 18 December, first try at the 2.0.0 control run: agent runs, retries and durations"
Enter
Type@6ms `sentry explore $P --dataset spans -F shipment.id -F span.status -F 'tags[agent.rate_limit_retries,number]' -F span.duration -q 'span.op:gen_ai.invoke_agent release:triage@2.0.0-fulltracking' --sort timestamp --period 3d`
Enter
Sleep 9s
Type "clear"
Enter
Type "# The error event Sentry linked to SHP-700259: which quota ran out, and the line that decided to retry"
Enter
Type "scripts/demo/quota-event.sh $P/b7c7177b9bb646cab0b9e43622e8ee97"
Enter
Sleep 12s
Type "clear"
Enter
Type "# 3.0.0 reads hours and minutes in the hint and stops on the daily quota instead of retrying"
Enter
Type "node --test test/retry.test.ts 2>&1 | grep -v -E 'suites|cancelled|skipped|todo|duration_ms'"
Enter
Sleep 7s
