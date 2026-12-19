#!/bin/bash
# Prints a Sentry agent conversation compactly for the demo video: the summary
# table, then one block per turn with its tool calls. Blank lines and the
# repeated user prompt are dropped. Usage: scripts/demo/conversation.sh <org>/<conversation-id>
sentry agent-conversation view "$1" 2> >(grep -v -E 'tls|ca-cert|silence|agent-proxy|release-registry' >&2) |
  grep -v -E '^\s*$|^user$|^Triage shipment|^tools$|━━|^Agent Conversation:' |
  grep -v -E '│ (Org|Projects|Started|Ended) ' | sed 's/^Turn /\nTurn /'
