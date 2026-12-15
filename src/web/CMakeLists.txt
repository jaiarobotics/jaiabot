###############################################################################
# Install npm dependencies into the jaiabot/build/<arch>/intermediate/web directory
#   npm will look here for the required packages for both jdv and jcc
#   This will ensure that both apps have the same library versions, as well as the "shared" library

# Get the web source tree into the intermediate directory
set(intermediate_web_dir ${project_INTERMEDIATE_DIR}/web)
file(MAKE_DIRECTORY ${intermediate_web_dir})

include(ConfigurePackageJSON)
configure_file(${CMAKE_CURRENT_SOURCE_DIR}/package.json ${intermediate_web_dir}/package.json COPYONLY)
configure_file(${CMAKE_CURRENT_SOURCE_DIR}/package-lock.json ${intermediate_web_dir}/package-lock.json COPYONLY)

# Output a stamp written only after a successful install, not node_modules itself,
# so an interrupted npm install is retried instead of treated as up to date.
set(npm_dependencies_stamp ${intermediate_web_dir}/npm_dependencies.stamp)

add_custom_command(OUTPUT ${npm_dependencies_stamp}
  COMMAND ${JAIA_RUN_QUIET} ${CMAKE_CURRENT_SOURCE_DIR}/install_dependencies.sh
  ARGS ${intermediate_web_dir}
  COMMAND ${CMAKE_COMMAND} -E touch ${npm_dependencies_stamp}
  DEPENDS ${CMAKE_CURRENT_SOURCE_DIR}/package.json.in ${CMAKE_CURRENT_SOURCE_DIR}/package-lock.json
  COMMENT "Installing npm dependencies for web apps"
  )

add_custom_target(npm_dependencies
  ALL
  DEPENDS ${intermediate_web_dir}/package-lock.json ${npm_dependencies_stamp}
  )

###############################################################################
# Generate the TypeScript protobuf types into the intermediate tree. They are not checked in;
# outside of CMake, run.sh and "npm run gen:proto" generate them into src/web/types/proto.

set(web_proto_include_dirs ${GOBY_INCLUDE_DIR} ${DCCL_INCLUDE_DIR} ${Protobuf_INCLUDE_DIRS})
list(REMOVE_DUPLICATES web_proto_include_dirs)
list(JOIN web_proto_include_dirs ":" web_proto_include_path)

set(web_protobuf_types_stamp ${CMAKE_CURRENT_BINARY_DIR}/protobuf_types.stamp)
file(GLOB_RECURSE web_proto_files ${project_SRC_DIR}/lib/messages/*.proto)

add_custom_command(OUTPUT ${web_protobuf_types_stamp}
  COMMAND ${JAIA_RUN_QUIET} ${CMAKE_COMMAND} -E env
    "PATH=${intermediate_web_dir}/node_modules/.bin:$ENV{PATH}"
    "JAIA_PROTO_INCLUDE_DIRS=${web_proto_include_path}"
    ${CMAKE_CURRENT_SOURCE_DIR}/gen_protobuf_types.sh ${intermediate_web_dir}/types/proto
  COMMAND ${CMAKE_COMMAND} -E touch ${web_protobuf_types_stamp}
  DEPENDS npm_dependencies ${web_proto_files} ${CMAKE_CURRENT_SOURCE_DIR}/gen_protobuf_types.sh
  COMMENT "Generating TypeScript protobuf types for web apps"
  )

add_custom_target(web_protobuf_types
  ALL
  DEPENDS ${web_protobuf_types_stamp}
  )

###############################################################################

file(GLOB_RECURSE jcc_src_files FOLLOW_SYMLINKS LIST_DIRECTORIES false ${CMAKE_CURRENT_SOURCE_DIR}/jcc/*)
file(GLOB jed_src_files ${CMAKE_CURRENT_SOURCE_DIR}/jed/*)
file(GLOB_RECURSE shared_src_files FOLLOW_SYMLINKS LIST_DIRECTORIES false ${CMAKE_CURRENT_SOURCE_DIR}/shared/*)

###############################################################################
# Copy the jcc/jed source code to the build/<arch>/intermediate/web/ directory
# We will be compiling it there, targeting the final location.

# Get the web source tree into the intermediate directory
file(GLOB src_files LIST_DIRECTORIES TRUE ${CMAKE_CURRENT_SOURCE_DIR}/*)
list(REMOVE_ITEM src_files
  ${CMAKE_CURRENT_SOURCE_DIR}/node_modules
  ${CMAKE_CURRENT_SOURCE_DIR}/dist
  ${CMAKE_CURRENT_SOURCE_DIR}/package.json
  ${CMAKE_CURRENT_SOURCE_DIR}/webpack.config.js
)

# Types run.sh generated into the source tree may be from older protos; the build generates its own
file(COPY ${src_files} DESTINATION ${intermediate_web_dir}
  REGEX "/types/proto$" EXCLUDE)

set(web_out_dir ${project_SHARE_DIR}/jaiabot/web)
# webpack reads this copy of its config. Only configure_file may write it: file(COPY) truncates
# the copy's time to the second, so an edit could look older than bundles built just before it
set(webpack_config ${intermediate_web_dir}/webpack.config.js)
configure_file(${CMAKE_CURRENT_SOURCE_DIR}/webpack.config.js ${webpack_config} COPYONLY)
set(check_web_bundle_script ${CMAKE_SOURCE_DIR}/cmake/CheckWebBundle.cmake)

set(jcc_jed_outputs
  ${web_out_dir}/jcc/client.js ${web_out_dir}/jcc/index.html
  ${web_out_dir}/jed/script.js ${web_out_dir}/jed/index.html)

# webpack does not rewrite an unchanged file, so touch them or they are rebuilt on every build
add_custom_command(OUTPUT ${jcc_jed_outputs}
  COMMAND npx webpack
  ARGS --mode production --env OUTPUT_DIR=${web_out_dir} --config-name jcc --config-name jed --stats errors-only
  COMMAND ${CMAKE_COMMAND} -DBUNDLE=${web_out_dir}/jcc/client.js -P ${check_web_bundle_script}
  COMMAND ${CMAKE_COMMAND} -DBUNDLE=${web_out_dir}/jed/script.js -P ${check_web_bundle_script}
  COMMAND ${CMAKE_COMMAND} -E touch_nocreate ${jcc_jed_outputs}
  WORKING_DIRECTORY ${intermediate_web_dir}/
  COMMENT "Building jcc and jed"
  DEPENDS npm_dependencies web_protobuf_types ${web_protobuf_types_stamp} ${jcc_src_files} ${jed_src_files} ${shared_src_files} ${webpack_config}
  )
add_custom_target(jcc_jed
  ALL
  DEPENDS npm_dependencies ${jcc_jed_outputs}
  )

# Copy the jcc server
file(COPY ${CMAKE_CURRENT_SOURCE_DIR}/server DESTINATION ${project_SHARE_DIR}/jaiabot/web)

# Copy the REST API server
file(COPY ${CMAKE_CURRENT_SOURCE_DIR}/rest_api DESTINATION ${project_SHARE_DIR}/jaiabot/web)

# Copy the CloudHub landing page and shared navigation (static, served by Caddy)
file(COPY ${CMAKE_CURRENT_SOURCE_DIR}/cloud DESTINATION ${project_SHARE_DIR}/jaiabot/web)
configure_file(${CMAKE_CURRENT_SOURCE_DIR}/jcc/public/favicon.png ${project_SHARE_DIR}/jaiabot/web/cloud/authelia/logo.png COPYONLY)

###############################################################################

install(DIRECTORY ${project_SHARE_DIR}/jaiabot/web DESTINATION share/jaiabot USE_SOURCE_PERMISSIONS)

if(build_jdv)
  add_subdirectory(jdv)
endif()


