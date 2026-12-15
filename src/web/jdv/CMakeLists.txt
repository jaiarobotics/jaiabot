set(jdv_outdir ${project_SHARE_DIR}/jaiabot/web/jdv/)
set(jdv_client_outdir ${jdv_outdir}/client/dist/)

# Copy the jdv server
file(COPY ${CMAKE_CURRENT_SOURCE_DIR}/server DESTINATION ${jdv_outdir})

###############################################################################
# Copy the jdv source code to the build/<arch>/intermediate/web/jdv directory
# We will be compiling it there, targeting the final location.

file(GLOB_RECURSE jdv_src_files FOLLOW_SYMLINKS LIST_DIRECTORIES false ${CMAKE_CURRENT_SOURCE_DIR}/jdv/*)

file(COPY ${CMAKE_CURRENT_SOURCE_DIR} DESTINATION ${intermediate_web_dir})

file(GLOB_RECURSE jdv_src_files FOLLOW_SYMLINKS LIST_DIRECTORIES false ${CMAKE_CURRENT_SOURCE_DIR}/client/src/*)
file(GLOB jdv_dist_files FOLLOW_SYMLINKS LIST_DIRECTORIES false ${CMAKE_CURRENT_SOURCE_DIR}/client/dist/*)
file(GLOB jdv_other_files FOLLOW_SYMLINKS LIST_DIRECTORIES false ${CMAKE_CURRENT_SOURCE_DIR}/client/*)

set(jdv_outputs ${jdv_client_outdir}/bundle.js ${jdv_client_outdir}/index.html)

add_custom_command(OUTPUT ${jdv_outputs}
  COMMAND npx webpack
  ARGS --mode production --env OUTPUT_DIR=${web_out_dir} --config-name jdv --stats errors-only
  COMMAND ${CMAKE_COMMAND} -DBUNDLE=${jdv_client_outdir}/bundle.js -P ${check_web_bundle_script}
  COMMAND ${CMAKE_COMMAND} -E touch_nocreate ${jdv_outputs}
  WORKING_DIRECTORY ${intermediate_web_dir}/
  COMMENT "Building jdv"
  DEPENDS npm_dependencies web_protobuf_types ${web_protobuf_types_stamp} ${jdv_src_files} ${webpack_config}
  )

add_custom_target(jdv
  ALL
  DEPENDS npm_dependencies ${jdv_outputs}
  )
