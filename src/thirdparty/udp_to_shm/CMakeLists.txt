include(FetchContent)
include(ReadCommonVersions)

FetchContent_Declare(aos_udp_to_shm
  URL https://github.com/appliedoceansciences/udp_to_shm/archive/${JAIA_VERSION_AOS_UDP_TO_SHM}.tar.gz
  URL_HASH SHA256=${JAIA_SHA256_AOS_UDP_TO_SHM}
  DOWNLOAD_EXTRACT_TIMESTAMP TRUE)
FetchContent_MakeAvailable(aos_udp_to_shm)

add_executable(udp_to_shm
  ${aos_udp_to_shm_SOURCE_DIR}/udp_to_shm.c
  ${aos_udp_to_shm_SOURCE_DIR}/shared_memory_ringbuffer.c)
target_compile_definitions(udp_to_shm PRIVATE GIT_VERSION="${JAIA_VERSION_AOS_UDP_TO_SHM}")
install(TARGETS udp_to_shm DESTINATION ${CMAKE_INSTALL_BINDIR})
