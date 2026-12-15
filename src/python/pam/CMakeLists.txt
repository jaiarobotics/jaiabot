add_jaiabot_python_app(TARGET jaiabot_driver_pam
  SUBDIR pam
  INCLUDES jaiabot/messages/pam.pb.h
           jaiabot/messages/mission.pb.h
           goby/middleware/frontseat/groups.h
           goby/middleware/protobuf/frontseat_data.pb.h)
