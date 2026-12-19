# Demo part 2: what Sentry recorded, read back with the Sentry CLI.
# Record from the repo root: VHS_NO_SANDBOX=true vhs scripts/demo/02-sentry.tape
Output "/tmp/srec/seg/02-sentry.mp4"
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

Type "# Agent runs per release, from Sentry's agent spans"
Enter
Type@6ms `sentry explore $P --dataset spans -F release -F 'count()' -F 'sum(gen_ai.usage.input_tokens)' -F 'p50(span.duration)' -q 'span.op:gen_ai.invoke_agent release:[triage@1.0.0,triage@2.0.0,triage@2.0.0-full,triage@3.0.0]' --period 3d`
Enter
Sleep 4s
Type "# Failed agent runs per release"
Enter
Type@6ms `sentry explore $P --dataset spans -F release -F 'count()' -q 'span.op:gen_ai.invoke_agent span.status:error release:[triage@1.0.0,triage@2.0.0,triage@2.0.0-full,triage@3.0.0]' --period 3d`
Enter
Sleep 8s
Type "clear"
Enter
Type "# Broken tool calls: every failed tool span records error.type and the arguments"
Enter
Type@6ms `sentry explore $P --dataset spans -F release -F gen_ai.conversation.id -F gen_ai.tool.call.arguments -F error.type -q 'span.op:gen_ai.execute_tool has:error.type release:[triage@1.0.0,triage@2.0.0,triage@2.0.0-full,triage@3.0.0]' --period 3d`
Enter
Sleep 9s
Type "clear"
Enter
Type "# 1.0.0, SHP-700666 as a conversation: turn 1 calls four tools at once and passes the shipment id as the customer"
Enter
Type "scripts/demo/conversation.sh furkangurbuz/triage@1.0.0-2026-12-21-SHP-700666"
Enter
Sleep 10s
Type "clear"
Enter
Type "# 3.0.0, the same shipment: get_customer waits for the customer_ref from get_shipment"
Enter
Type "scripts/demo/conversation.sh furkangurbuz/triage@3.0.0-demo-2026-12-21-SHP-700666"
Enter
Sleep 10s
