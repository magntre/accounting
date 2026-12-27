#!/bin/sh
for pause in ${RETRY_PAUSES-5 15}; do
  "$@" && exit 0
  echo "retry: that failed, trying again in $pause s" >&2
  sleep "$pause"
done
exec "$@"
