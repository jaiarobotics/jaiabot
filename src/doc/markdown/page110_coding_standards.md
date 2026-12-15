# Jaia Coding Standards

## Function Comments (TypeScript)
```
/**
 * Describe what the function does
 *
 * @param {string} name Briefly explain why we need this parameter
 * @returns {string} Briefly describe what is being returned
 */
function createGreeting(name: string) {
  return `Hello ${name},` 
}
```

### Explanation of the comments:

* **Description**: Provides a brief overview of what the function is designed to do

* **Parameters**: Justifies why the parameters are needed

* **Return Value**: Specifies the output of the function

*This type of comment helps future developers understand the purpose of the function and what to expect when using it.*

### More Examples
```
/**
 * Determines which runs in a mission are eligible to start and plays those runs
 * 
 * @param {MissionInterface} mission Holds the runs 
 * @param {CommandList} addRuns A set of runs to be added to the mission
 * @returns {void}
 */
runMission(mission: MissionInterface, addRuns: CommandList) {
  // Run mission
}
```

```
/**
 * Reset mission planning
 * 
 * @param {MissionInterface} mission Used to access the mission state
 * @param {boolean} needConfirmation Does the deletion require a confirmation by the opertor?
 * @returns {Promise<boolean>} Did the deletion occur?
 */
async deleteAllRunsInMission(mission: MissionInterface, needConfirmation: boolean) {
  // Delete all runs
}
```

## Function Comments (Python)

Python functions use [Google style docstrings](https://google.github.io/styleguide/pyguide.html#383-functions-and-methods), which is what the existing Python code in this repository uses.

```
def create_greeting(name: str) -> str:
    """Describe what the function does

    Args:
        name (str): Briefly explain why we need this parameter

    Returns:
        str: Briefly describe what is being returned
    """
    return f"Hello {name},"
```

### Explanation of the docstring:

* **Description**: The first line gives a brief overview of what the function is designed to do. Add further paragraphs after a blank line when one line is not enough

* **Args**: One line per parameter, as `name (type): description`. Mark a parameter with a default value as `optional` and state the default

* **Returns**: The type and meaning of the return value. Leave this section out when the function returns nothing

* **Raises**: Lists the exceptions the function raises itself and when. Leave this section out when there are none

### More Examples
```
def clamp(value: float, minimum: float, maximum: float):
    """Clamps the input value between a minimum and maximum value.

    Args:
        value (float): Input value to clamp.
        minimum (float): Minimum allowable value to return.
        maximum (float): Maximum allowable value to return.

    Returns:
        float: The clamped value, equivalent to `min(maximum, max(minimum, value))`.
    """
    return min(maximum, max(minimum, value))
```

```
def interpolateTo(self, destinationDrift: "Drift", distance: float, units: str = 'km'):
    """Interpolate between this drift and another drift, a certain distance toward the other drift.

    Args:
        destinationDrift (Drift): The destination drift to interpolate toward.
        distance (float): Distance along the rhumb line to the destination drift.
        units (str, optional): Units of the distance. Defaults to 'km'.

    Returns:
        Drift: A drift object that's interpolated between self and the destinationDrift drift object.
    """
    # Interpolate
```

```
def getColorMapPolygons(bottomDives: List[BottomDive], contourValues: List[float]):
    """Gets a list of GeoJSON polygons representing a color contour map for a trio of input `BottomDive` objects.

    Args:
        bottomDives (List[BottomDive]): A list of three input bottom dives.
        contourValues (List[float]): The array of contour values that will correspond to each color in the returned color map.

    Raises:
        Exception: When no relevant contour values span this triangle simplex.

    Returns:
        list[dict]: A list of dictionaries representing GeoJSON for the resulting filled colormap polygons for this simplex.
    """
    # Build the polygons
```

*This documentation partially produced by LLM AI*
