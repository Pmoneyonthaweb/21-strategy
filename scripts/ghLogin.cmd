@echo off
rem Starts the GitHub CLI device-login flow; the one-time code and URL are written to sim-results\logs\gh-login.log
"C:\Program Files\GitHub CLI\gh.exe" auth login --hostname github.com --git-protocol https --web --skip-ssh-key < NUL > sim-results\logs\gh-login.log 2>&1
