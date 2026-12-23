add_test(NAME jaiabot_test_rest_api
  COMMAND ${PYTHON3_EXECUTABLE} -m unittest discover -v -s ${CMAKE_CURRENT_SOURCE_DIR} -p "test_*.py")
set_tests_properties(jaiabot_test_rest_api PROPERTIES
  ENVIRONMENT "PYTHONPATH=${PYJAIAPROTOBUF_SRC_OUTDIR}:${project_SRC_DIR}/python/pyjaia/src:${project_SRC_DIR}/web/rest_api")
