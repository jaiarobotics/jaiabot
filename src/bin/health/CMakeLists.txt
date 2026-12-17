add_jaiabot_application(TARGET jaiabot_health
  PROTOS config.proto
  SOURCES app.cpp
    linux_hardware_thread.cpp
    time_thread.cpp
    helm_ivp_thread.cpp
    motor_thread.cpp
    sensor_watchdog_thread.cpp
    iridium_status_thread.cpp
  LINK_DEFAULT_LIBRARIES
  LINK_LIBRARIES boost_filesystem sqlite3
)

