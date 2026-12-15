# The generators in config/gen run the built jaia_ip and jaia_bounds
add_test(NAME jaiabot_test_config_gen
  COMMAND ${PYTHON3_EXECUTABLE} -m unittest discover -v -s ${CMAKE_CURRENT_SOURCE_DIR} -p "test_*.py")
set_tests_properties(jaiabot_test_config_gen PROPERTIES
  ENVIRONMENT "JAIABOT_BIN_DIR=${project_BIN_DIR}")
