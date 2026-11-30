#!/usr/bin/env bash
# Configura o agendamento no crontab do Linux para rodar o Chronos-2 todo dia às 03:00 e enviar ao Git

set -euo pipefail

DIR="$( cd "$( dirname "${BASH_SOURCE[0]}" )/.." >/dev/null 2>&1 && pwd )"
RUNNER_PATH="$DIR/scripts/run_chronos_daily.sh"
LOG_PATH="$DIR/logs/chronos_daily.log"

chmod +x "$RUNNER_PATH"
mkdir -p "$DIR/logs"

CRON_JOB="0 3 * * * /bin/bash \"$RUNNER_PATH\" >> \"$LOG_PATH\" 2>&1"

# Remove qualquer agendamento anterior do run_chronos_daily.sh e instala o de 03:00
(crontab -l 2>/dev/null | grep -vF "$RUNNER_PATH" || true; echo "$CRON_JOB") | crontab -
echo "✓ Agendamento atualizado no crontab: todo dia às 03:00."
echo "  Comando: $CRON_JOB"
