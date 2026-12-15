# turf, numpy and scipy are only installed in the venv, so this runs with its interpreter
if(build_python_venv AND NOT CMAKE_CROSSCOMPILING)
  add_test(NAME jaiabot_test_pyjaia
    COMMAND ${project_SHARE_DIR}/jaiabot/python/venv/bin/python3 -m unittest discover -v -s ${CMAKE_CURRENT_SOURCE_DIR} -p "test_*.py")
endif()
