# Using the Jaiabot Simulator in Docker

- [Introduction to the Docker Simulator](#introduction-to-the-docker-simulator)
  - [Before You Start](#before-you-start)
  - [Install Docker Desktop](#install-docker-desktop)
  - [Using Docker to run the Jaia Simulator](#using-docker-to-run-the-jaia-simulator)
- [Run the Jaia Simulator in Docker](#run-the-jaia-simulator-in-docker)
  - [Check That the Simulator Started](#check-that-the-simulator-started)
- [Open JCC](#open-jcc)
- [Open JDV](#open-jdv)
- [Stop the simulator](#stop-the-simulator)
- [Troubleshooting the Docker Simulator](#troubleshooting-the-docker-simulator)
- [Configure the Simulator](#configure-the-simulator)
- [Additional Features](#additional-features)
  - [Use the Jaia REST API](#use-the-jaia-rest-api)
    - [REST API Example](#rest-api-example)
  - [Manage additional Docker images locally](#manage-additional-docker-images-locally)
- [Appendix: Advanced Use](#appendix-advanced-use)
  - [Using docker run](#using-docker-run)
    - [Start the container with docker run](#start-the-container-with-docker-run)
    - [Stop the container started with docker run](#stop-the-container-started-with-docker-run)
  - [Working with images locally (Linux platforms only)](#working-with-images-locally-linux-platforms-only)

## Introduction to the Docker Simulator

Docker allows applications to run in environments other than the one they were developed for by encapsulating the application in a container.  The container will run an image, which is a self contained run time environment for the application.  The Jaia Simulator, including JCC, JDV and the REST API can be run on any machine using Docker.

Once the simulator is running, these are available on your machine:

| What | Address |
| --- | --- |
| JCC | http://localhost:40001/ |
| JDV | http://localhost:40011/ |
| REST API | http://localhost:9092/jaia/v1/status/all |

### Before You Start

You need:

* Docker Desktop, installed and running (see [Install Docker Desktop](#install-docker-desktop)). The steps below use the `docker compose` command, which Docker Desktop includes.
* An internet connection the first time you start the simulator, because Docker downloads the simulator image from Docker Hub. The image is several gigabytes, so the first start takes much longer than later ones.
* Ports `40001`, `40011` and `9092` free on your machine.
* IPv6 enabled on your machine. The simulator does not start fully without it (see [Troubleshooting the Docker Simulator](#troubleshooting-the-docker-simulator)).

### Install Docker Desktop

We recommend installing Docker Desktop for your host machine as this provides all of the Docker tools necessary with a single installation.  The installation of Docker Desktop is outside of the scope of this document.  Docker provides very good documentation on their website.

Basic steps

1. Open a browser.
2. Open Docker Desktop webpage [https://docs.docker.com/desktop/](https://docs.docker.com/desktop/) .
3. At the bottom of the page there should be section titled "Install Docker Desktop" with links for different operating systems.
4. Click the link for the instructions for your machine.
5. Follow instructions on page.

### Using Docker to run the Jaia Simulator

Installing Docker Desktop installs all the tools needed to run the Jaia Simulator.  However, the Docker Desktop application can not be used to launch the Jaia Simulator directly.
The user will use a terminal/command prompt environment to run the Jaiabot Docker Simulation. Detailed instructions follow.

## Run the Jaia Simulator in Docker

1. Open the Docker Desktop application.  This ensures all Docker services are running.
2. Open a browser.
3. Enter the URL [https://github.com/jaiarobotics/jaiabot/tree/3.y/scripts/sim-docker/docker-compose.yml](https://github.com/jaiarobotics/jaiabot/tree/3.y/scripts/sim-docker/docker-compose.yml)
4. Download the `docker-compose.yml` file.
   * Above the code on the right there is download button to download the raw file to your computer (down arrow) .
5. Open your Downloads folder and move the `docker-compose.yml` file to your home folder.
6. Open your Terminal app (Windows Powershell, Mac Terminal, Ubuntu Terminal).
7. Change to your home folder.
    ```
    cd ~
    ```
8. Create a `jdv_data` folder in your home folder.  This will be used to access JDV data in the container.
    ```
    mkdir jdv_data
    ```
9. Start the simulator.
    ```
    docker compose up -d jaia-sim
    ```
    The first time, Docker downloads the `gobysoft/jaiabot-sim:3.y-test` image named in `docker-compose.yml` before it starts the container.
10. The Jaia Simulator (includes JCC, JDV, REST API) is now running in a background container named `jaia-sim-container`. It simulates two bots and one hub, as set in `docker-compose.yml` (see [Configure the Simulator](#configure-the-simulator)).

Steps 2 to 5 are only needed the first time. After that, start the simulator again with steps 1, 6, 7 and 9.

### Check That the Simulator Started

1. List the running containers.
    ```
    docker ps
    ```
    The list should include a container named `jaia-sim-container`.
2. Show what the simulator has printed so far.
    ```
    docker logs jaia-sim-container
    ```
    Near the top, the simulator reports the fleet it was asked to start and where JCC is served:
    ```
    Generated all.launch with 2 bots and 1 hubs @ warp 2x using comms: wifi
    JCC: connect to http://127.0.0.1:40001
    ```
    After that it lists each program it launched, and then prints a status line every few seconds. The simulator is up when that line reads:
    ```
    [all] 20:28:02: All processes running
    ```
    If the line names a missing process instead, see [Troubleshooting the Docker Simulator](#troubleshooting-the-docker-simulator).

    That line only covers the programs the launcher starts: the simulated bots and hubs, and the REST API. The JCC and JDV web servers are started separately, before the launcher, and are not part of it. To check them, open their addresses in the next two sections. If one of them failed to start, its error is near the top of the `docker logs` output.
3. [Open JCC](#open-jcc).

## Open JCC

1. Open a browser.
2. Enter the URL http://localhost:40001/ .

## Open JDV

1. Open a browser.
2. Enter the URL http://localhost:40011/ .

JDV shows the logs in the `jdv_data` folder you created.

## Stop the simulator

1. Open the Terminal app.
2. Change to your home folder.
3. Enter the following command.
    ```
    docker compose down
    ```

This stops the container and removes it. The `jdv_data` folder and the downloaded image are kept.

## Troubleshooting the Docker Simulator

**`docker` commands report an error before anything starts**

* Check that the Docker engine is running with `docker ps -a`. If you get an error, launch your Docker Desktop app and try again.
* `docker compose` reads the `docker-compose.yml` file in the folder you run it from. If it cannot find the file, change to the folder you moved the file to (your home folder in the steps above).

**The container will not start because a port or the container name is in use**

* The simulator always uses ports `40001`, `40011` and `9092` and the container name `jaia-sim-container`. Stop an earlier simulator with `docker compose down` (or `docker stop jaia-sim-container` if you started it with `docker run`), and close any other program using those ports.

**JCC, JDV or the REST API does not answer**

* Give the simulator a little time after `docker compose up`, then check its output with `docker logs jaia-sim-container` as described in [Check That the Simulator Started](#check-that-the-simulator-started).
* If `docker ps` no longer lists `jaia-sim-container`, the simulator has exited. `docker ps -a` lists stopped containers too, and `docker logs jaia-sim-container` still shows what it printed.

**The log shows `Address family not supported by protocol` or a missing process**

The simulator needs IPv6 inside the container: JDV listens on an IPv6 address, and the hub's hub-to-hub link uses the container's IPv6 loopback. Without IPv6, JDV exits with

```
OSError: [Errno 97] Address family not supported by protocol
```

and, some time later, the status line changes from `All processes running` to a line such as

```
[all] 20:29:58: Missing PID: 88 (was:  goby_launch -P -d100 hub.launch)
```

The REST API on port `9092` does not answer either.

Enable IPv6 on the machine that runs Docker. If its kernel has IPv6 switched off, the simulator cannot run there.

If the machine has IPv6 but the container has it turned off, turn it on for the container by adding these lines to the `jaia-sim` service in `docker-compose.yml`, at the same indentation as `ports:`:

```
    sysctls:
      - net.ipv6.conf.all.disable_ipv6=0
```

With `docker run`, the same setting is `--sysctl net.ipv6.conf.all.disable_ipv6=0`.

**Finding out more**

`docker logs` carries the output of the JCC and JDV web servers and of the launcher, not of the simulated programs. Each of those runs in its own `screen` session inside the container:

1. Open a shell in the running container.
    ```
    docker exec -it jaia-sim-container bash
    ```
2. List the sessions with `screen -ls`, and attach to one with `screen -r <name>`. The names start with the bot or hub they belong to, for example `bot1_fleet30.jaiabot_fusion` or `hub1_fleet30.jaiabot_hub_manager`. Detach again with `Ctrl+A` then `D`.
3. The Goby logs of the hub and the bots are in `/var/log/jaiabot/hub` and `/var/log/jaiabot/bot`.

## Configure the Simulator

Docker compose provides a platform-independent way to configure and run docker containers.  The user can configure the JAIA Simulator simply by editing the `docker-compose.yml` file.

1. Stop the simulator if it is running (see [Stop the simulator](#stop-the-simulator)).
2. Open the `docker-compose.yml` file in your home folder using any standard text editor. If you do not have it yet, download it from [https://github.com/jaiarobotics/jaiabot/tree/3.y/scripts/sim-docker/docker-compose.yml](https://github.com/jaiarobotics/jaiabot/tree/3.y/scripts/sim-docker/docker-compose.yml) .
3. Edit the settings you want to change.

   * `image:` the image and tag you want to run
     * docker will automatically pull the image from the hub if needed
     * to fetch a newer build of a tag you already have, run `docker compose pull jaia-sim`
   * `environment:` Set Jaia sim environment variables to configure the simulator (see the table below)
   * `ports:` Defines the ports used by the sim, do not edit
   * `volumes:` Maps local folder to JDV data folder in the sim container
     * replace `./jdv_data` with other local folder if needed
     * do not edit `/var/log/jaiabot/bot_offload`
4. Save the file and start the simulator again with `docker compose up -d jaia-sim`.

| Variable | Meaning | Value when not set in the file |
| --- | --- | --- |
| `JAIA_SIM_BOTS` | Number of simulated bots | none, always set it |
| `JAIA_SIM_WARP` | Time warp: how many times faster than real time the simulation runs | none, always set it |
| `JAIA_SIM_FLEET` | Fleet number. The supplied `docker-compose.yml` sets 30 | 0 |
| `JAIA_SIM_HUBS` | Number of simulated hubs. Each hub runs its own REST API: hub 1 on port 9092, hub 2 on 9093, and so on, so also add a line such as `- "9093:9093"` under `ports:` to reach the second | 1 |
| `JAIA_SIM_COMMS` | The links to simulate, any of (x)bee, (w)ifi and (i)ridium, for example `wi`. See [Iridium simulation](page050_communications.md#simulation) | `w` |
| `JAIA_SIM_IRIDIUM_ARGS` | Extra arguments for each bot's Iridium modem simulator, for example `--sbdix_failure_rate 0.2` | none |

The file as it is in the repository:

```
# Docker Compose file for launching the JAIA Simulator
# To launch the simulator 
# docker compose up -d jaia-sim
# To stop the simulator
# docker compose down

services:

  jaia-sim:
    image: gobysoft/jaiabot-sim:3.y-test   # image to use for simulation
    container_name: jaia-sim-container     # name of container for simulation

    # Simulation Environment
    environment:
      JAIA_SIM_BOTS: 2
      JAIA_SIM_WARP: 2
      JAIA_SIM_FLEET: 30

    # Expose necessary ports for simulation communication
    # All ports will be available at localhost
    ports:
      - "40001:40001"      # JCC 
      - "40011:40011"      # JDV
      - "9092:9092"        # REST API

    volumes:
      # shared folder mapping for JDV, replace "./jdv_data" with other directory as needed
      - ./jdv_data:/var/log/jaiabot/bot_offload

    stdin_open: true # Include stdin and tty so user can attach to running container
    tty: true
    restart: "no" # Remove the container after running
```

## Additional Features

### Use the Jaia REST API

The Jaia REST API can be exercised in the Docker simulation by submitting the appropriate URLs in a web browser.

For more information on using the REST API see [REST API](page012_rest_api.md) .

#### REST API Example

**Get status of bot #2**

1. Open a browser.
2. Submit URL in browser.

* `http://localhost:9092/jaia/v1/status/b2`

returns

```
{
  "request": {
    "status": true,
    "target": {
      "bots": [2]
    }
  },
  "status": {
    "bots": [
      {
        "attitude": {
          "course_over_ground": 180,
          "heading": 166,
          "pitch": 85,
          "roll": -57
        },
        "battery_percent": 95,
        "bot_id": 2,
        "bot_type": "HYDRO",
        "calibration_status": 3,
        "depth": 0,
        "hdop": 1.01,
        "health_state": "HEALTH__OK",
        "link": "LINK_WIFI",
        "location": {
          "lat": 41.661405,
          "lon": -71.272252
        },
        "mission_state": "PRE_DEPLOYMENT__IDLE",
        "pdop": 2.2,
        "received_time": "1744898838214380",
        "salinity": 20,
        "speed": {
          "over_ground": 0
        },
        "temperature": 14.96,
        "time": "1744898838000000",
        "wifi_link_quality_percentage": 100
      }
    ]
  },
  "target": {
    "bots": [2]
  }
}
```

### Manage additional Docker images locally

Jaiabot Docker Simulation images are generated for both AMD64 and ARM64 host machines and pushed to the [Gobysoft Dockerhub](https://hub.docker.com/r/gobysoft/jaiabot-sim/tags) with each release of Jaiabot software.  The `docker-compose.yml` file above downloads the `3.y-test` image.  If the user wishes to use a different version of the simulator they can simply edit the image tag as described in [Configure the Simulator](#configure-the-simulator).  If the user wishes to manage multiple images on their machine they can use the following instructions.

1. Open a browser.
2. Enter URL [https://hub.docker.com/r/gobysoft/jaiabot-sim/tags](https://hub.docker.com/r/gobysoft/jaiabot-sim/tags) .
3. Choose the `<tag>` of the version you want (e.g. `3.0.0`, `3.y-beta`, `3.y-continuous`, or `3.y-test`) for the latest of the respective repository.

   * You do not need to specify the architecture in the tag (arm vs. amd), docker will pull the appropriate image for your machine architecture.
   * Use the "Copy" button on the web page to copy the pull command.
4. Open the Terminal app on your system.
5. Check that docker engine is running.

   * `docker ps -a`
     * if you get an error launch your Docker Desktop app.
6. Paste or type the docker pull command into your Terminal app.

   * `docker pull gobysoft/jaiabot-sim:3.y-continuous`
7. Check image in the Terminal.

   * `docker images` will list all available images on your machine.  You should see one that looks like the following.

     ```
     REPOSITORY                   TAG                    IMAGE ID       CREATED        SIZE
     gobysoft/jaiabot-sim         2.0.0                  751dc04f83a9   21 hours ago   2.68GB

     ```

## Appendix: Advanced Use

The commands described in this section need to be run in a Terminal app.

### Using docker run

If the user does not want to use docker compose, the simulation can also be run using the `docker run` command.

#### Start the container with docker run

`docker run --rm --name jaia-sim-container -d -i -t -p 40001:40001 -p 9092:9092 -p 40011:40011 --env JAIA_SIM_BOTS=5 --env JAIA_SIM_WARP=3 --env JAIA_SIM_FLEET=30 -v ./jdv_data:/var/log/jaiabot/bot_offload gobysoft/jaiabot-sim:3.y-continuous /bin/bash`

Explanation of command.

```
  "docker run" Command to run the image in a new container 
  "--rm" Tells docker to remove the container after it is stopped
  "--name jaia-sim-container" Names the container "jaia-sim-container"
  "-d -i -t" Tells docker to run in a detached mode and to include an interactive terminal. This allows the user to log into the running container if needed (advanced)
  "-p 40001:40001" Exposes the port used by JCC to the host machine
  "-p 9092:9092" Exposes the port used for the REST API to the host machine
      - Example: Rest API -> http://localhost:9092/jaia/v1/status/all
  "-p 40011:40011" Exposes the port used by JDV to the host machine
  "--env JAIA_SIM_BOTS=5" Number of bots used in sim
  "--env JAIA_SIM_WARP=3" Warp factor used in sim
  "--env JAIA_SIM_FLEET=30" Fleet number used in sim
  "-v ./jdv_data:/var/log/jaiabot/bot_offload" Mounts the bot_offload folder in the container to ./jdv_data on host machine
  "gobysoft/jaiabot-sim:3.y-continuous" Identifies the image to run the user should change this to the image they want
  "/bin/bash" Tells docker to launch a bash shell
```

Two more environment variables set the simulated comms:

- `--env JAIA_SIM_COMMS=wi`: the links to simulate, any of (x)bee, (w)ifi and (i)ridium (default `w`). See [Iridium simulation](page050_communications.md#simulation).
- `--env JAIA_SIM_IRIDIUM_ARGS="--sbdix_failure_rate 0.2"`: extra arguments for each bot's Iridium modem simulator.

To simulate several hubs that hear each other over hub-to-hub, as a fleet's hubs and its CloudHub do, set `--env JAIA_SIM_HUBS=2` (default 1). Each hub runs its own REST API: hub 1 on port 9092, hub 2 on 9093, and so on, so add `-p 9093:9093` to reach the second. Hub-to-hub runs over the container's IPv6 loopback, so if the container has IPv6 turned off, also add `--sysctl net.ipv6.conf.all.disable_ipv6=0`.

#### Stop the container started with docker run

The following command will shut down the simulator, stop the container and remove it.

`docker stop jaia-sim-container`

### Working with images locally (Linux platforms only)

This section is intended for experienced Linux users only. Building and managing images locally is not recommended on other platforms, please use pre-built images.

_All commands should be executed in the `jaiabot/scripts/sim-docker` folder_

**Build the image** (advanced)

`./build-image.sh`

* builds the image locally from the `continuous` Jaia packages
* tags image `jaiauser:jaia-sim-image`

**Launch the container**

`./launch-container.sh`

* This will launch the Docker container to run the simulation, using the `jaiauser:jaia-sim-image` image.

**Save the image**

`./save-image.sh`

* This saves the Docker Image to a file for transport.
* The file will be named ./jaia-sim-image.tar.gz.

**Load the image**

`./load-image.sh`

* This loads the Docker Image from the file jaia-sim-image.tar.gz.
* The file should be in the local folder when the script is run.

**Other useful Docker commands**

`docker images` This will list all available images on your machine.

```
  REPOSITORY   TAG                  IMAGE ID       CREATED             SIZE
  jaiauser     jaia-sim-image       777cba4e942c   About an hour ago   5.46GB
```

`docker ps` This will list all running Docker containers.

```
  CONTAINER ID   IMAGE                          COMMAND                  CREATED          STATUS          PORTS     NAMES
  f377d7195cfc   jaiauser:jaia-sim-image        "/bin/bash -li /entr…"   28 minutes ago   Up 28 minutes             jaia-sim-container
```

`docker stop <container-id>` This will stop the running container.

`docker rm <container-id>` This can be used to remove a stopped container if needed.

`docker rmi <image-id>` This can be used to remove an image. Note if an image is used by a container, even one that is stopped, you will not be able to remove it. You must first remove the container.

`docker exec -it jaia-sim-container bash` This can be used to log into a running container. This can be useful if you want to monitor how things are running.

*This documentation partially produced by LLM AI*
