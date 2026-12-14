add_test(NAME jaiabot_test_web_bundle_check
  COMMAND ${PYTHON3_EXECUTABLE} -m unittest discover -v -s ${CMAKE_CURRENT_SOURCE_DIR} -p "test_*.py")
set_tests_properties(jaiabot_test_web_bundle_check PROPERTIES
  ENVIRONMENT "CMAKE_COMMAND=${CMAKE_COMMAND}")
