# map_names needs no build products; the MapTileServer tests skip unless rasterio and numpy are installed
add_test(NAME jaiabot_test_map_tile_server
  COMMAND ${PYTHON3_EXECUTABLE} -m unittest discover -v -s ${CMAKE_CURRENT_SOURCE_DIR} -p "test_*.py")
