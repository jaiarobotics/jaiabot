add_executable(jaiabot_test_data_offload_commanding_hubs commanding_hubs.cpp)
target_link_libraries(jaiabot_test_data_offload_commanding_hubs jaiabot_messages)
add_test(NAME jaiabot_test_data_offload_commanding_hubs COMMAND jaiabot_test_data_offload_commanding_hubs)

add_executable(jaiabot_test_data_offload_pull_trigger pull_trigger.cpp)
target_link_libraries(jaiabot_test_data_offload_pull_trigger jaiabot_messages)
add_test(NAME jaiabot_test_data_offload_pull_trigger COMMAND jaiabot_test_data_offload_pull_trigger)

# Runs the scripts from the source tree against a stub ssh, so it needs no build products
add_test(NAME jaiabot_test_data_offload_scripts
  COMMAND ${PYTHON3_EXECUTABLE} -m unittest discover -v -s ${CMAKE_CURRENT_SOURCE_DIR} -p "test_*.py")
