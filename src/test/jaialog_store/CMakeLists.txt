# The log name tests need no build products; the JaialogStore tests skip unless h5py,
# dataclasses_json and the jaiabot Python messages are importable
add_test(NAME jaiabot_test_jaialog_store
  COMMAND ${PYTHON3_EXECUTABLE} -m unittest discover -v -s ${PROJECT_SOURCE_DIR}/src/python/pyjaia/tests -p "test_jaialog_store.py")
