# Tests the REST API's survey planner, which needs only the generated Python messages, not a hub
add_test(NAME jaiabot_test_rest_api_survey_planner
  COMMAND ${PYTHON3_EXECUTABLE} -m unittest discover -v -s ${project_SRC_DIR}/web/rest_api/test -p "test_survey_planner*.py")
set_tests_properties(jaiabot_test_rest_api_survey_planner PROPERTIES
  ENVIRONMENT "PYTHONPATH=${PYJAIAPROTOBUF_SRC_OUTDIR}:${project_SRC_DIR}/python/pyjaia/src:${project_SRC_DIR}/web/rest_api")
