#!/usr/bin/env bash

##
## Usage:
## ./container-build-and-deploy.sh 172.20.11.102
##
## Cross-compiles this source tree in the build Docker container and deploys it to each of the
## targets given on the command line. If no targets are given, the code is just built, but not
## pushed. "jaia dev local_deploy" is a friendlier front end that takes host codes (e.g. b1f6)
## rather than addresses, and exposes the environmental variables below as command line flags.
##
## The systemd services are always generated and enabled for the target's type (bot or hub), which
## is read from the target's own debconf database.
##
## Env var "jaiabot_clean" can be set to "true" to revert each target to its packaged install instead of building and deploying.
## Env var "jaiabot_rebuild_image" can be set to "true" to rebuild the build container image first. If unset, the image is built only when it does not yet exist.
## Env var "jaiabot_debconf_selections" can be set to a debconf-set-selections format file to configure the target from that file instead of from the target's own debconf database
## Env var "jaiabot_machine_type" can be set to one of: virtualbox, which will build amd64 binaries instead. If unset, the target will be the standard arm64 embedded system.
## Env var "jaiabot_repo" can be set to one of: release, continuous, beta, test, which will set the repository to use for install 'apt' dependencies in the Docker container. If unset, "release" will be used.
## Env var "jaiabot_version" can be set to one of: 1.y, 2.y, etc. which will set the version of the 'apt' repository. If unset, the value of "$jaia_version_release_branch" will be used (the default for this current branch).
## Env var "jaiabot_distro" can be set to one of: focal, jammy which will set the Ubuntu distribution to use. If unset, the value of "$jaia_version_ubuntu_codename" will be used.

set -e

botuser=jaia
script_dir=$(cd "$(dirname "$0")" && pwd)

source "${script_dir}/build-config.sh"

cd "${jaia_root}"

# ssh forwards the local LC_* variables, and the target only has C.UTF-8 generated, so without
# this perl warns on every remote command that it could not set the locale
remote_locale="LC_ALL=C.UTF-8"

docker_run() {
    docker run --label jaiabot_build=true --env JAIA_BUILD_NPROC --env jaiabot_machine_type \
           -v "${jaia_root}":/home/${botuser}/jaiabot -w /home/${botuser}/jaiabot "$@"
}

if [ "${jaiabot_clean}" = "true" ]; then
    if [ $# -eq 0 ]; then
        echo "❌ Cleaning needs at least one target"
        exit 1
    fi

    # piped in rather than run from the target's copy, which the clean removes
    for remote in "$@"; do
        echo "🟢 Reverting ${remote} to the packaged install"
        ssh ${botuser}@"${remote}" "${remote_locale} bash -s" < "${script_dir}/target-clean.sh"
    done
    exit 0
fi

if [ "${jaiabot_rebuild_image}" = "true" ] || [ "$(docker image ls ${image_name} --format='true')" != "true" ]; then
    echo "🟢 Building the docker ${image_name} image"
    "${script_dir}/container-image-build.sh"
fi

echo "🟢 Building jaiabot apps using docker ${image_name} image to ${build_dir}"
docker_run -t ${image_name} ./scripts/build/container-build.sh "${build_dir}"

echo "🟢 Cleaning old library files"
docker_run -t ${image_name} ./scripts/build/clean-lib-directory.py

# The container builds as root; the per-target debconf selections are written here as this user
docker_run ${image_name} chown -R "$(id -u):$(id -g)" "${build_dir}"

# The targets must have the same goby and dccl versions as the image the binaries were built against.
# The image can hold a package for both the build and the target architecture.
image_package_version() {
    docker_run ${image_name} dpkg-query -W -f='${Version}' "$1:${arch}" | sed 's/~.*//'
}
docker_libgoby_version=$(image_package_version libgoby3)
docker_libdccl_version=$(image_package_version libdccl5)
docker_runtime_packages=$(docker_run ${image_name} ./scripts/build/runtime-packages.sh "${build_dir}" "${arch}" | tr '\n' ' ')

if [ $# -eq 0 ]; then
    echo "             -----------"
    echo "Not Deploying as you didn't specify any targets"
    exit 0
fi

for remote in "$@"; do
    echo "🟢 Uploading to ${remote}"

    # Generated inside the loop: each bot has its own bot_id, so one file
    # made before it would give every target in the deploy the same identity.
    selections=${build_dir}/jaiabot-embedded.selections

    if [ -n "${jaiabot_debconf_selections}" ]; then
        echo "🟢 Using debconf selections from ${jaiabot_debconf_selections}"
        cp "${jaiabot_debconf_selections}" "${selections}"
    else
        echo "🟢 Reading debconf selections from ${remote}"
        # debconf-get-selections writes 'unknown' as the owner when the package
        # isn't registered; rewrite it to the package name
        ssh ${botuser}@"${remote}" "${remote_locale} sudo debconf-get-selections | grep 'jaiabot-embedded/'" \
            | sed 's/^unknown/jaiabot-embedded/' > "${selections}"
    fi

    if [ ! -s "${selections}" ]; then
        echo "❌ No jaiabot-embedded debconf answers found for ${remote}."
        echo "   Install jaiabot-embedded there first, or set jaiabot_debconf_selections=<file>."
        exit 1
    fi

    # Python services running as root leave root-owned __pycache__ on the target that rsync can't delete
    rsync -za --force --relative --delete --exclude node_modules/ --exclude venv/ --exclude __pycache__/ \
          ./${build_dir}/bin ./${build_dir}/include ./${build_dir}/share/ ./${build_dir}/lib \
          ./${selections} ./config ./scripts ./src/sh \
          ${botuser}@"${remote}":/home/${botuser}/jaiabot/

    # Login to the target, and deploy the software
    ssh ${botuser}@"${remote}" \
        "${remote_locale} jaiabot_repo=${repo} docker_libgoby_version=${docker_libgoby_version} docker_libdccl_version=${docker_libdccl_version} docker_runtime_packages='${docker_runtime_packages}' ./jaiabot/scripts/build/target-deploy.sh ${build_dir}"

    echo "When you're ready, ssh ${botuser}@${remote} and run 'sudo systemctl restart jaiabot'"
done
