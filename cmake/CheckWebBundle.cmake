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

# A script tag inside a comment loads nothing. CMake's regular expressions cannot match the
# shortest comment, so the comments are cut out one at a time
string(FIND "${index_html_content}" "<!--" comment_start)
while(NOT comment_start EQUAL -1)
  string(SUBSTRING "${index_html_content}" 0 ${comment_start} before_comment)
  string(SUBSTRING "${index_html_content}" ${comment_start} -1 from_comment)
  string(FIND "${from_comment}" "-->" comment_end)
  if(comment_end EQUAL -1)
    set(index_html_content "${before_comment}")
  else()
    math(EXPR comment_end "${comment_end} + 3")
    string(SUBSTRING "${from_comment}" ${comment_end} -1 after_comment)
    set(index_html_content "${before_comment}${after_comment}")
  endif()
  string(FIND "${index_html_content}" "<!--" comment_start)
endwhile()

string(REPLACE "." "\\." bundle_name_regex "${bundle_name}")
if(NOT index_html_content MATCHES "<script[^>]*[ \t\r\n]src=[\"']?(\\./)?${bundle_name_regex}[\"']?[ \t\r\n/>]")
  message(FATAL_ERROR "${index_html} does not load ${bundle_name}")
endif()
