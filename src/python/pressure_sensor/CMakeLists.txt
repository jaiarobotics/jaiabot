add_jaiabot_python_app(TARGET jaiabot_driver_pressure
  SUBDIR pressure_sensor
  INCLUDES jaiabot/messages/sensor/pressure_temperature.pb.h)

# publishes readings straight onto pressure_temperature, to test the dive states in simulation
add_jaiabot_python_app(TARGET jaiabot_pressure_inject
  SUBDIR pressure_sensor
  INTERFACE_YML ${CMAKE_CURRENT_SOURCE_DIR}/inject_interface.yml
  INCLUDES jaiabot/messages/sensor/pressure_temperature.pb.h)
