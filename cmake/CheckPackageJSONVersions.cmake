include(ReadCommonVersions)

set_property(DIRECTORY APPEND PROPERTY CMAKE_CONFIGURE_DEPENDS ${CMAKE_SOURCE_DIR}/scripts/common-versions.env)

function(_jaia_check_package_json_version json package_json_name package common_versions_key out_problems)
  string(TOUPPER ${common_versions_key} expected_var)
  set(expected "${${expected_var}}")
  set(common_versions_entry "scripts/common-versions.env has ${common_versions_key}=${expected}")
  set(fix "Set both to the same version, then run \"npm install\" in src/web to update package-lock.json.")
  set(package_problems)
  set(found FALSE)

  foreach(section dependencies devDependencies optionalDependencies peerDependencies)
    string(JSON range ERROR_VARIABLE err GET "${json}" ${section} ${package})
    if(err)
      continue()
    endif()
    set(found TRUE)
    string(REGEX REPLACE "^[~^]" "" version "${range}")
    if(expected STREQUAL "" OR NOT version STREQUAL expected)
      list(APPEND package_problems
        "${package_json_name} has ${section}.${package}=\"${range}\" but ${common_versions_entry}. ${fix}")
    endif()
  endforeach()

  if(NOT found)
    list(APPEND package_problems
      "${package_json_name} does not list ${package} in any dependency section, but ${common_versions_entry}. Add \"${package}\": \"^${expected}\" to devDependencies, then run \"npm install\" in src/web to update package-lock.json.")
  endif()

  set(${out_problems} ${${out_problems}} ${package_problems} PARENT_SCOPE)
endfunction()

# setup-tools-build.sh installs webpack globally from common-versions.env, so the versions npm
# installs for the web apps must not drift from it.
function(jaia_check_package_json_versions package_json)
  file(RELATIVE_PATH package_json_name ${CMAKE_SOURCE_DIR} ${package_json})
  file(READ ${package_json} json)
  string(JSON ignored ERROR_VARIABLE err TYPE "${json}")
  if(err)
    message(FATAL_ERROR "Could not parse ${package_json_name}: ${err}")
  endif()

  set(problems)
  _jaia_check_package_json_version("${json}" ${package_json_name} webpack jaia_version_webpack problems)
  _jaia_check_package_json_version("${json}" ${package_json_name} webpack-cli jaia_version_webpack_cli problems)

  if(problems)
    list(JOIN problems "\n" message)
    message(FATAL_ERROR "${message}")
  endif()
endfunction()
