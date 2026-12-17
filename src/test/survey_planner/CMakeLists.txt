add_test(NAME jaiabot_test_survey_planner
  COMMAND ${PYTHON3_EXECUTABLE} -m unittest discover -v -s ${CMAKE_CURRENT_SOURCE_DIR} -p "test_*.py")
set_tests_properties(jaiabot_test_survey_planner PROPERTIES
  ENVIRONMENT "PYTHONPATH=${PYJAIAPROTOBUF_SRC_OUTDIR}:${project_SRC_DIR}/python/pyjaia/src")
