#!/bin/bash

set -e

# Kill all descendants if we exit or are killed
trap "trap - SIGTERM && kill -- -$$" SIGINT SIGTERM EXIT

source "$(dirname "${BASH_SOURCE[0]}")/../../python/resolve_venv.sh"
require_venv

# Install the dependency packages
../install_dependencies.sh ../

WEB_APPS_DIR="$(pwd)/../../../build/web_dev/"
JDV_DIR="${WEB_APPS_DIR}/jdv/client/dist"

# Start server
pushd server > /dev/null
    "${JAIA_VENV_DIR}/bin/python3" jaiabot_data_vision.py -a ${JDV_DIR} -p 40011 -l INFO $@ &
popd > /dev/null

# Build client
pushd .. > /dev/null
    echo "🟢 Building JDV into ${JDV_DIR}"
    npx webpack --mode development --env OUTPUT_DIR=${WEB_APPS_DIR} --config-name jdv --stats minimal --watch
popd > /dev/null
