#!/bin/bash
# Prints what matters in a Gemini 429 error event stored in Sentry: which quota
# ran out, its limit, the retry hint, and the in-app frame where the agent
# decided to retry. Usage: scripts/demo/quota-event.sh <org>/<project>/<event-id>
quiet() { grep -v -E 'tls|ca-cert|silence|agent-proxy|release-registry|^cached|use -f to refresh' >&2; }
json=$(sentry event view "$1" --json 2> >(quiet))
echo "quota:       $(grep -o -E 'GenerateRequests[A-Za-z-]+' <<<"$json" | head -1)"
echo "limit:       $(grep -o -E 'quotaValue[^0-9]+[0-9]+' <<<"$json" | grep -o -E '[0-9]+$' | head -1) requests"
echo "retry hint:  $(grep -o -E 'retry in [0-9hm.]+s' <<<"$json" | head -1)"
echo
sentry event view "$1" 2> >(quiet) | grep -v -E '^cached|use -f to refresh' | sed -n '/^at paced/,/^at <anonymous>/p' | sed '$d'
