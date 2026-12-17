add_test(NAME jaiabot_test_python_drivers
  COMMAND ${PYTHON3_EXECUTABLE} -m unittest discover -v -s ${CMAKE_CURRENT_SOURCE_DIR} -p "test_*.py")
set_tests_properties(jaiabot_test_python_drivers PROPERTIES
  ENVIRONMENT "JAIABOT_PYTHON_PROTO_DIR=${PYJAIAPROTOBUF_SRC_OUTDIR}")
