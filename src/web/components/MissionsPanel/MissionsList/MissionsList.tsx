// React
import { useContext, useEffect, useState } from "react";

// Jaia
import { JaiaContext, JaiaDispatchContext } from "../../../context/JaiaContext";
import { JaiaActions } from "../../../context/jaia-actions";
import RouteStops from "./RouteStops";
import MissionAssignMenu from "../MissionAssignMenu/MissionAssignMenu";
import MissionRoutingButton from "./MissionRoutingButton/MissionRoutingButton";
import DeleteMissionButton from "../../../components/__buttons__/DeleteMissionButton/DeleteMissionButton";

import {
    MAX_SPEED,
    MIN_SPEED,
    MAX_REPEATS,
    MIN_REPEATS,
    MDI_BUTTON_SIZE,
    UNASSIGNED_ID,
} from "../../../utils/constants";
import { accordionTheme, addDropdownListener, scrollMissionsList } from "../../../utils/style";
import { RoutingLevel } from "../../../utils/routing/routing-status";
import JaiaToggle from "../../../components/JaiaToggle/JaiaToggle";

// MUI | MDI
import ExpandMoreIcon from "@mui/icons-material/ExpandMore";
import Icon from "@mdi/react";
import { mdiContentDuplicate, mdiTrashCanOutline, mdiPencilOutline, mdiCheck } from "@mdi/js";
import {
    Accordion,
    AccordionDetails,
    AccordionSummary,
    Button,
    TextField,
    ThemeProvider,
} from "@mui/material";

import "./MissionsList.less";

interface MissionsListProps {
    workspace?: boolean;
    /** Each mission's routing level by mission ID, undefined for a mission with no waypoints */
    routingLevels: ReadonlyMap<number, RoutingLevel | undefined>;
}

interface Props {
    missionID: number;
}

export default function MissionsList(props: MissionsListProps) {
    const jaiaContext = useContext(JaiaContext);
    const jaiaDispatch = useContext(JaiaDispatchContext);

    useEffect(() => addDropdownListener("mission-accordion", "missions-list"));

    function handleAccordionChange(missionID: number, isMissionAccordionExpanded: boolean) {
        jaiaDispatch({
            type: JaiaActions.CLICKED_MISSION_ACCORDION,
            missionID,
            isMissionAccordionExpanded,
        });
    }

    function handleDuplicateMissionClick(missionID: number) {
        jaiaDispatch({ type: JaiaActions.DUPLICATE_MISSION, missionID });
        scrollMissionsList();
    }

    function handleToggleEditClick(missionID: number) {
        jaiaDispatch({ type: JaiaActions.CLICKED_EDIT_MISSION, missionID });
    }

    function deleteMission(missionID: number) {
        if (window.confirm(`Delete Mission ${missionID} and its waypoints?`)) {
            jaiaDispatch({ type: JaiaActions.DELETE_MISSION, missionID });
        }
    }

    return (
        <div id="missions-list" data-testid="missions-list">
            {Array.from(jaiaContext.missionSet.getMissions().values()).map((mission) => {
                const id = mission.getMissionID();
                const editing = jaiaContext.missionSet.getMissionIDInEditMode() === id;
                const count = mission.getWaypoints().length;
                return (
                    <ThemeProvider theme={accordionTheme} key={id}>
                        <Accordion
                            className={
                                props.workspace
                                    ? "mission-accordion accordion-container"
                                    : "mission-accordion"
                            }
                            expanded={jaiaContext.missionAccordionStates[id] ?? false}
                            onChange={(event, expanded) => handleAccordionChange(id, expanded)}
                        >
                            {/* Spans, since MUI puts the Accordion's first child in an <h3> */}
                            <span className="mission-accordion-header">
                                <AccordionSummary
                                    className={
                                        props.workspace
                                            ? "mission-accordion-summary accordion-summary"
                                            : "mission-accordion-summary"
                                    }
                                    expandIcon={<ExpandMoreIcon />}
                                >
                                    <span className="mission-accordion-title">
                                        <span>
                                            {props.workspace ? "Mission " + id : "Mission-" + id}
                                            {props.workspace && (
                                                <small>
                                                    {" "}
                                                    · {count} {count === 1 ? "stop" : "stops"}
                                                </small>
                                            )}
                                        </span>
                                        <span className="mission-assignment">
                                            {jaiaContext.missionsManager.assignmentLabel(id)}
                                        </span>
                                    </span>
                                </AccordionSummary>
                                <span className="mission-status-icons">
                                    <MissionRoutingButton
                                        mission={mission}
                                        routingLevel={props.routingLevels.get(id)}
                                    />
                                    {props.workspace && (
                                        <button
                                            className="remove-mission"
                                            aria-label={"Delete Mission " + id}
                                            title="Delete mission"
                                            onClick={() => deleteMission(id)}
                                        >
                                            <Icon path={mdiTrashCanOutline} size={0.95} />
                                        </button>
                                    )}
                                </span>
                            </span>
                            <AccordionDetails className="mission-accordion-details">
                                {props.workspace ? (
                                    <>
                                        <MissionBots missionID={id} />
                                        <div className="route-fields">
                                            <MissionRepeatsInput missionID={id} workspace />
                                            <TransitSpeed missionID={id} />
                                            <button
                                                aria-pressed={editing}
                                                aria-label={
                                                    editing
                                                        ? "Done editing Mission " + id
                                                        : "Edit Mission " + id
                                                }
                                                onClick={() => handleToggleEditClick(id)}
                                            >
                                                <Icon
                                                    path={editing ? mdiCheck : mdiPencilOutline}
                                                    size={0.8}
                                                />
                                                {editing ? "Done" : "Edit"}
                                            </button>
                                        </div>
                                        <RouteStops mission={mission} editing={editing} />
                                    </>
                                ) : (
                                    <>
                                        <div className="mission-accordion-row">
                                            <MissionAssignMenu missionID={id} />
                                            <MissionRepeatsInput missionID={id} />
                                        </div>
                                        <div className="mission-accordion-row">
                                            <Button
                                                className="jaia-button"
                                                aria-label="duplicate-mission"
                                                data-testid={`duplicate-mission-${id}`}
                                                onClick={() => handleDuplicateMissionClick(id)}
                                            >
                                                <Icon
                                                    path={mdiContentDuplicate}
                                                    size={MDI_BUTTON_SIZE}
                                                    title="Duplicate Mission"
                                                />
                                            </Button>
                                            <DeleteMissionButton deleteAll={false} missionID={id} />
                                            <JaiaToggle
                                                checked={() => editing}
                                                onClick={() => handleToggleEditClick(id)}
                                                label="Edit"
                                                title="ToggleEditMode"
                                                testLabel={`Edit Mission ${id}`}
                                            />
                                        </div>
                                    </>
                                )}
                            </AccordionDetails>
                        </Accordion>
                    </ThemeProvider>
                );
            })}
        </div>
    );
}

/**
 * Repeats input for a mission. The field can be emptied to type a new count, while the
 * mission keeps its last count until one is entered.
 */
function MissionRepeatsInput(props: Props & { workspace?: boolean }) {
    const jaiaContext = useContext(JaiaContext);
    const jaiaDispatch = useContext(JaiaDispatchContext);
    const [isEmpty, setIsEmpty] = useState(false);

    /**
     * Dispatches action to update the number of repeats for the mission
     *
     * @param {string} repeats Desired number of mission repeats
     * @returns {void}
     */
    const handleRepeatsChange = (repeats: string) => {
        const isRepeatsEmpty = repeats.trim() === "";
        setIsEmpty(isRepeatsEmpty);
        if (isRepeatsEmpty) {
            return;
        }
        jaiaDispatch({
            type: JaiaActions.CHANGE_MISSION_REPEATS,
            missionRepeats: Number(repeats),
            missionID: props.missionID,
        });
    };

    const inputProps = {
        value: isEmpty ? "" : jaiaContext.missionSet.getMission(props.missionID).getRepeats(),
        onChange: (event: React.ChangeEvent<HTMLInputElement>) =>
            handleRepeatsChange(event.target.value),
        onBlur: () => setIsEmpty(false),
    };
    return props.workspace ? (
        <label>
            Repeats
            <input type="number" min={MIN_REPEATS} max={MAX_REPEATS} {...inputProps} />
        </label>
    ) : (
        <TextField
            label="Repeats"
            size="small"
            className="mission-repeats"
            autoComplete="off"
            {...inputProps}
        />
    );
}

function MissionBots({ missionID }: Props) {
    const { bots, missionsManager } = useContext(JaiaContext);
    const dispatch = useContext(JaiaDispatchContext);
    const ids = new Set([...bots.getBots().keys(), ...missionsManager.getBotIDs(missionID)]);
    return (
        <fieldset className="mission-bots">
            <legend>Assign bots</legend>
            {!ids.size && <span>No bots connected</span>}
            <div>
                {[...ids]
                    .sort((a, b) => a - b)
                    .map((id) => {
                        const current = missionsManager.getMissionID(id);
                        const selected = current === missionID;
                        const busy = !selected && current !== UNASSIGNED_ID;
                        return (
                            <button
                                key={id}
                                disabled={busy}
                                aria-label={`Assign Bot ${id} to Mission ${missionID}`}
                                title={busy ? "Assigned to Mission " + current : "Bot " + id}
                                aria-pressed={selected}
                                onClick={() =>
                                    dispatch({
                                        type: JaiaActions.TOGGLE_MISSION_BOT,
                                        missionID,
                                        botID: id,
                                    })
                                }
                            >
                                {selected && <Icon path={mdiCheck} size={0.7} />} {id}
                                {busy && <small>M{current}</small>}
                            </button>
                        );
                    })}
            </div>
        </fieldset>
    );
}

const speeds = Array.from({ length: MAX_SPEED - MIN_SPEED + 1 }, (_, i) => MIN_SPEED + i);

function TransitSpeed({ missionID }: Props) {
    const mission = useContext(JaiaContext).missionSet.getMission(missionID);
    const dispatch = useContext(JaiaDispatchContext);
    const mixed = mission.hasMixedTransitSpeeds();
    return (
        <label className="mission-speed">
            Transit speed
            <select
                value={mixed ? "" : mission.getTransitSpeed()}
                onChange={(event) =>
                    dispatch({
                        type: JaiaActions.CHANGE_MISSION_SPEEDS,
                        missionID,
                        missionSpeeds: { transit: Number(event.target.value) },
                    })
                }
            >
                {mixed && (
                    <option value="" disabled>
                        Varies
                    </option>
                )}
                {speeds.map((speed) => (
                    <option key={speed} value={speed}>
                        {speed} m/s
                    </option>
                ))}
            </select>
        </label>
    );
}
