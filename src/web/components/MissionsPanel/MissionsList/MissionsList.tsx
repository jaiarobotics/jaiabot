// React
import { useContext, useEffect, useState } from "react";

// Jaia
import { JaiaContext, JaiaDispatchContext } from "../../../context/JaiaContext";
import { JaiaActions } from "../../../context/jaia-actions";
import RouteStops from "./RouteStops";
import MissionAssignMenu from "../MissionAssignMenu/MissionAssignMenu";
import MissionRoutingButton from "./MissionRoutingButton/MissionRoutingButton";
import DeleteMissionButton from "../../../components/__buttons__/DeleteMissionButton/DeleteMissionButton";

import { missionsManager } from "../../../data/missions_manager/missions-manager";
import { MAX_SPEED, MIN_SPEED, MDI_BUTTON_SIZE, UNASSIGNED_ID } from "../../../utils/constants";
import { accordionTheme, addDropdownListener, scrollMissionsList } from "../../../utils/style";
import { RoutingLevel } from "../../../utils/routing/routing-status";
import JaiaToggle from "../../../components/JaiaToggle/JaiaToggle";

// MUI | MDI
import ExpandMoreIcon from "@mui/icons-material/ExpandMore";
import Icon from "@mdi/react";
import { mdiContentDuplicate } from "@mdi/js";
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

    /**
     * Triggered when the expand/collapse state is changed on the Accordion component
     *
     * @param {number} missionID Signals which mission accordion the operator clicked
     * @param  {boolean} isExpanded Expanded state of the accordion after the click
     * @returns {void}
     */
    const handleAccordionChange = (missionID: number, isExpanded: boolean) => {
        jaiaDispatch({
            type: JaiaActions.CLICKED_MISSION_ACCORDION,
            missionID: missionID,
            isMissionAccordionExpanded: isExpanded,
        });
    };

    /**
     * Provides the expand/collapse state of the mission accordion when the component renders
     *
     * @param {number} missionID Determines which mission accordion state to check
     * @returns {void}
     */
    const isMissionAccordionExpanded = (missionID: number) => {
        if (missionID in jaiaContext.missionAccordionStates) {
            return jaiaContext.missionAccordionStates[missionID];
        }
        return false;
    };

    /**
     * Triggered when the operator clicks the duplicate mission button
     *
     * @param {number} missionID ID of the mission to be duplicated
     * @returns {void}
     *
     * @notes
     * To be implemented in a separate ticket
     */
    const handleDuplicateMissionClick = (missionID: number) => {
        jaiaDispatch({
            type: JaiaActions.DUPLICATE_MISSION,
            missionID: missionID,
        });
        scrollMissionsList();
    };

    /**
     * Triggered when the operator clicks the edit mission toggle
     *
     * @param {number} missionID ID of the mission toggled
     * @returns {void}
     */
    const handleToggleEditClick = (missionID: number) => {
        jaiaDispatch({
            type: JaiaActions.CLICKED_EDIT_MISSION,
            missionID: missionID,
        });
    };

    return (
        <div id="missions-list" data-testid="missions-list">
            {Array.from(jaiaContext.missionSet.getMissions().values()).map((mission) => {
                return (
                    <ThemeProvider theme={accordionTheme} key={mission.getMissionID()}>
                        <Accordion
                            className="mission-accordion"
                            expanded={isMissionAccordionExpanded(mission.getMissionID())}
                            onChange={(event, expanded) =>
                                handleAccordionChange(mission.getMissionID(), expanded)
                            }
                        >
                            {/* Spans, since MUI puts the Accordion's first child in an <h3> */}
                            <span className="mission-accordion-header">
                                <AccordionSummary
                                    className="mission-accordion-summary"
                                    expandIcon={<ExpandMoreIcon />}
                                >
                                    <MissionAccordionTitle missionID={mission.getMissionID()} />
                                    {props.workspace && (
                                        <span className="waypoint-count">
                                            {mission.getWaypoints().length}{" "}
                                            {mission.getWaypoints().length === 1 ? "stop" : "stops"}
                                        </span>
                                    )}
                                </AccordionSummary>
                                {/* Laid over the summary, not inside it, since it is a button itself */}
                                <span className="mission-status-icons">
                                    <MissionRoutingButton
                                        mission={mission}
                                        routingLevel={props.routingLevels.get(
                                            mission.getMissionID(),
                                        )}
                                    />
                                </span>
                            </span>
                            <AccordionDetails className="mission-accordion-details">
                                <div className="mission-accordion-row">
                                    <MissionAssignMenu missionID={mission.getMissionID()} />
                                    <MissionRepeatsInput missionID={mission.getMissionID()} />
                                </div>
                                <div className="mission-accordion-row">
                                    {props.workspace ? (
                                        <TransitSpeed missionID={mission.getMissionID()} />
                                    ) : (
                                        <Button
                                            className="jaia-button"
                                            aria-label="duplicate-mission"
                                            data-testid={`duplicate-mission-${mission.getMissionID()}`}
                                            onClick={() =>
                                                handleDuplicateMissionClick(mission.getMissionID())
                                            }
                                        >
                                            <Icon
                                                path={mdiContentDuplicate}
                                                size={MDI_BUTTON_SIZE}
                                                title="Duplicate Mission"
                                            />
                                        </Button>
                                    )}
                                    <DeleteMissionButton
                                        deleteAll={false}
                                        missionID={mission.getMissionID()}
                                    />
                                    <JaiaToggle
                                        checked={() =>
                                            jaiaContext.missionSet.getMissionIDInEditMode() ===
                                            mission.getMissionID()
                                        }
                                        onClick={() =>
                                            handleToggleEditClick(mission.getMissionID())
                                        }
                                        label="Edit"
                                        title="ToggleEditMode"
                                        testLabel={`Edit Mission ${mission.getMissionID()}`}
                                    />
                                </div>
                                {props.workspace && (
                                    <RouteStops
                                        mission={mission}
                                        editing={
                                            jaiaContext.missionSet.getMissionIDInEditMode() ===
                                            mission.getMissionID()
                                        }
                                    />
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
function MissionRepeatsInput(props: Props) {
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

    return (
        <TextField
            label="Repeats"
            size="small"
            className="mission-repeats"
            autoComplete="off"
            value={isEmpty ? "" : jaiaContext.missionSet.getMission(props.missionID).getRepeats()}
            onChange={(event) => handleRepeatsChange(event.target.value)}
            onBlur={() => setIsEmpty(false)}
        />
    );
}

function MissionAccordionTitle(props: Props) {
    const assignedBotID = missionsManager.getBotID(props.missionID) ?? -1;
    return (
        <div className="mission-accordion-title">
            <p>{`Mission-${props.missionID}`}</p>
            <p className="mission-assignment">
                {assignedBotID === UNASSIGNED_ID ? "Unassigned" : `Bot-${assignedBotID}`}
            </p>
        </div>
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
