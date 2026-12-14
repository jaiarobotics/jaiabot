#!/usr/bin/env bash

declare -a ProcessArray=(
    gobyd
    goby_launch
    goby_liaison
    goby_moos_gateway
    goby_opencpn_interface
    goby_intervehicle_portal
    jaiabot_comms_manager
    jaiabot_ctd_manager
    jaiabot_driver_arduino
    jaiabot_driver_camera
    jaiabot_engineering
    jaiabot_fusion
    jaiabot_health
    jaiabot_hub_manager
    jaiabot_metadata
    jaiabot_pid_control
    jaiabot_sensors
    jaiabot_simulator
    jaiabot_storm_manager
    jaiabot_web_portal
    socat
    jaiabot_mission_manager
    goby_gps
    goby_logger
    goby_coroner
    moos_gen.sh
    MOOSDB
    pHelmIvP
    pMarineViewer
    uProcessWatch
    pNodeReporter
    uSimMarine
    pMarinePID
    gpsd
    )

# started as "python3 <script>", so their process name is python3
declare -a PythonScriptArray=(
    adafruit/jaiabot_driver_imu.py
    atlas_scientific_ezo_ec/jaiabot_driver_salinity.py
    pressure_sensor/jaiabot_driver_pressure.py
    motor/rpm.py
    rest_api/app.py
    xbee_simulator/jaiasim_xbee.py
    Iridium9602.py
    iridium_mt_forward_server.py
    )

for process in ${ProcessArray[@]}; do
    if sudo killall -q $process; then
        echo "found and killed: $process"
    else
        echo "       not found: $process"
    fi
done

for script in ${PythonScriptArray[@]}; do
    # "sudo pkill -f" would match its own sudo, which has the script on its command line
    if pids=$(pgrep -f $script); then
        sudo kill $pids
        echo "found and killed: $script"
    else
        echo "       not found: $script"
    fi
done
