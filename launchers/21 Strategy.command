#!/bin/zsh
# Double-click to start 21 Strategy (always http://localhost:5173, history kept on disk). Make a Finder alias of this file to keep one on the Desktop.
cd "${0:A:h}/.." || exit 1
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
npm run app
