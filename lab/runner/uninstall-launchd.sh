#!/bin/bash
# Unload and remove the LaunchAgent. Campaign state and evidence stay on disk.
set -uo pipefail

LABEL="com.pmoneyonthaweb.decision-lab-discovery"
launchctl bootout "gui/$UID/$LABEL" 2>/dev/null || true
rm -f "$HOME/Library/LaunchAgents/$LABEL.plist"
echo "unloaded and removed $LABEL (campaign data preserved)"
