#!/bin/bash

set -euo pipefail

exec node_modules/.bin/tsx scripts/prepack.ts "$@"