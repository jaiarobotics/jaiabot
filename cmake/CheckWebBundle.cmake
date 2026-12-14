# Fails unless a web app's bundle was built, is not empty and is loaded by the index.html beside it:
#   cmake -DBUNDLE=<path to the bundle> -P CheckWebBundle.cmake

if(NOT BUNDLE)
  message(FATAL_ERROR "Usage: cmake -DBUNDLE=<path to the bundle> -P CheckWebBundle.cmake")
endif()

if(NOT EXISTS "${BUNDLE}" OR IS_DIRECTORY "${BUNDLE}")
  message(FATAL_ERROR "webpack did not write the bundle ${BUNDLE}")
endif()

file(SIZE "${BUNDLE}" bundle_size)
if(bundle_size EQUAL 0)
  message(FATAL_ERROR "The bundle ${BUNDLE} is empty")
endif()

get_filename_component(bundle_dir "${BUNDLE}" DIRECTORY)
get_filename_component(bundle_name "${BUNDLE}" NAME)
set(index_html "${bundle_dir}/index.html")

if(NOT EXISTS "${index_html}")
  message(FATAL_ERROR "webpack did not write ${index_html}, the page that loads ${bundle_name}")
endif()

file(READ "${index_html}" index_html_content)
string(REPLACE "." "\\." bundle_name_regex "${bundle_name}")
if(NOT index_html_content MATCHES "<script[^>]*[ \t\r\n]src=[\"']?(\\./)?${bundle_name_regex}[\"']?[ \t\r\n/>]")
  message(FATAL_ERROR "${index_html} does not load ${bundle_name}")
endif()
