# Reads the launch files and the script in the source tree, so it needs no build
# products
add_test(NAME jaiabot_test_sim_launch
  COMMAND ${PYTHON3_EXECUTABLE} -m unittest discover -v -s ${CMAKE_CURRENT_SOURCE_DIR} -p "test_*.py")
