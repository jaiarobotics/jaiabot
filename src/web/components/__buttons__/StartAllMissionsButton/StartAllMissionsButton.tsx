import { useContext, useRef, useState } from "react";
import isEqual from "lodash/isEqual";
import { JaiaDispatchContext } from "../../../context/JaiaContext";
import { JaiaActions } from "../../../context/jaia-actions";

import TakeControlDialog from "../TakeControl/TakeControlDialog/TakeControlDialog";
import { StartAllMissionsDialog } from "./StartAllMissionsDialog";
import { DisabledCodes } from "../disabled-codes";
import { describeRouteWarningsForBots } from "../route-warnings";

import { Icon } from "@mdi/react";
import { Button } from "@mui/material";
import { mdiPlay } from "@mdi/js";

import Bot from "../../../data/bots/bot";
import Mission from "../../../data/mission_set/mission";

import { missionsManager } from "../../../data/missions_manager/missions-manager";
import { exclusionZoneSet } from "../../../data/exclusion_zones/exclusion-zone-set";
import { buildZoneGeometry } from "../../../utils/routing/router";
import { getRouteWarnings, RouteWarning } from "../../../utils/routing/routing-status";

import { Command, Command_CommandType } from "@proto/jaiabot/messages/jaia_dccl";
import { MissionPlan } from "@proto/jaiabot/messages/mission";
import { ButtonNames, ButtonTypes, DialogActions } from "../../../types/context-types";
import { isCommandAvailable, isControllingClient, sendBotCommand } from "../../../utils/commands";
import { MDI_BUTTON_SIZE, MIN_BATTERY_PERCENT, UNASSIGNED_ID } from "../../../utils/constants";
import { warning } from "../../../utils/notifications";

interface Props {
    bots: Map<number, Bot>;
    missions: Map<number, Mission>;
    missionSetName: string;
}

type DisabledCodeGroup = [DisabledCodes, number[]];

enum SkipReasons {
    NOT_READY,
    MISSION_CHANGED,
}

/**
 * Produces the button to start all missions.
 * It manages the alert/confirm dialog that appears when clicking on the button.
 */
export default function StartAllMissionsButton(props: Props) {
    const jaiaDispatch = useContext(JaiaDispatchContext);
    const [isDialogVisible, setIsDialogVisible] = useState(false);
    const [botReadyStates, setBotReadyStates] = useState(
        new Map<DisabledCodes, number[]>(initBotReadyStates()),
    );
    const [isTakeControlVisible, setIsTakeControlVisible] = useState(false);
    const [routeWarnings, setRouteWarnings] = useState<string[]>([]);
    const confirmedPlans = useRef(new Map<number, MissionPlan>());

    // The sends outlive the render that started them, so they must not read that render's props
    const latestProps = useRef(props);
    latestProps.current = props;

    /**
     * Loops through the connected Bots and categorizes them based on their
     * readiness to start a mission
     *
     * @returns {Map<DisabledCodes, number[]>} Bot IDs grouped by what, if anything, blocks them
     */
    const findBotReadyStates = () => {
        const updatedBotReadyStates = new Map<DisabledCodes, number[]>(initBotReadyStates());

        const { bots, missions } = latestProps.current;

        for (const [botID, bot] of bots.entries()) {
            if (bot.isCommsDropped()) {
                updatedBotReadyStates.get(DisabledCodes.NO_COMMS).push(botID);
            } else if (
                !isCommandAvailable(
                    Command_CommandType.START_MISSION,
                    bot.getMissionStatus().missionState,
                )
            ) {
                updatedBotReadyStates.get(DisabledCodes.MISSION_STATE).push(botID);
            } else if (isMissionUnassigned(botID)) {
                updatedBotReadyStates.get(DisabledCodes.NO_MISSION).push(botID);
            } else if (!missions.get(missionsManager.getMissionID(botID))?.hasGoals()) {
                updatedBotReadyStates.get(DisabledCodes.NO_WAYPOINTS).push(botID);
            }

            // Download queue
            else if (isCritiallyLowBattery(bot.getBatteryPercent())) {
                updatedBotReadyStates.get(DisabledCodes.LOW_BATTERY).push(botID);
            } else {
                updatedBotReadyStates.get(DisabledCodes.NONE).push(botID);
            }
        }

        return updatedBotReadyStates;
    };

    /**
     * Stores each Bot's readiness to start a mission. This sets the foundation for
     * creating the correct alert/confirm message.
     *
     * @returns {void}
     */
    const groupBotsByReadyState = () => {
        const updatedBotReadyStates = findBotReadyStates();
        const readyBotIDs = updatedBotReadyStates.get(DisabledCodes.NONE);
        setBotReadyStates(updatedBotReadyStates);
        setRouteWarnings(findRouteWarnings(readyBotIDs));
        confirmedPlans.current = new Map(
            readyBotIDs.map((botID) => [botID, packageAssignedMission(botID)]),
        );
    };

    /**
     * Packages the mission currently assigned to a Bot
     *
     * @param {number} botID Bot whose mission to package
     * @returns {MissionPlan | undefined} Plan for the Hub/Bot, or undefined without a mission
     */
    const packageAssignedMission = (botID: number) => {
        const { missions, missionSetName } = latestProps.current;
        return missions
            .get(missionsManager.getMissionID(botID))
            ?.packageMissionForHub(missionSetName);
    };

    /**
     * Checks whether a Bot can still be sent the mission the operator was shown
     *
     * @param {number} botID Bot to check
     * @param {Map<number, MissionPlan>} plans Plans the operator was shown, by Bot ID
     * @returns {SkipReasons | undefined} Why the Bot must be skipped, or undefined to send
     */
    const findSkipReason = (botID: number, plans: Map<number, MissionPlan>) => {
        if (!findBotReadyStates().get(DisabledCodes.NONE).includes(botID)) {
            return SkipReasons.NOT_READY;
        }
        if (!isEqual(packageAssignedMission(botID), plans.get(botID))) {
            return SkipReasons.MISSION_CHANGED;
        }
        return undefined;
    };

    /**
     * Checks each Bot's assigned mission route, its return leg when it repeats, and the Bot's
     * path to its first waypoint against the exclusion zones
     *
     * @param {number[]} readyBotIDs IDs of the Bots to check
     * @returns {string[]} One line per warning, listing the Bots it applies to
     */
    const findRouteWarnings = (readyBotIDs: number[]) => {
        const geometry = buildZoneGeometry(exclusionZoneSet.getZones());
        const botsByWarning = new Map<RouteWarning, number[]>([
            [RouteWarning.ROUTE_CROSSES_ZONE, []],
            [RouteWarning.RETURN_LEG_CROSSES_ZONE, []],
            [RouteWarning.APPROACH_CROSSES_ZONE, []],
            [RouteWarning.START_INSIDE_ZONE, []],
        ]);
        for (const botID of readyBotIDs) {
            const { bots, missions } = latestProps.current;
            const mission = missions.get(missionsManager.getMissionID(botID));
            if (!mission) continue;
            const start = bots.get(botID).getLocation();
            for (const warning of getRouteWarnings(mission, start, geometry)) {
                botsByWarning.get(warning).push(botID);
            }
        }
        return describeRouteWarningsForBots(botsByWarning);
    };

    /**
     * Triggers the state to open the alert/confirm dialog box with the Bots
     * categorized to produce the correct alert/confirm message
     *
     * @returns {void}
     */
    const handleClick = () => {
        if (props.bots.size === 0) {
            return;
        }

        const hasControl = isControllingClient();

        if (!hasControl) {
            setIsTakeControlVisible(true);
        } else {
            groupBotsByReadyState();
            setIsDialogVisible(true);
            jaiaDispatch({
                type: JaiaActions.CLICKED_BUTTON,
                buttonType: ButtonTypes.COMMAND,
                buttonName: ButtonNames.START_ALL_MISSIONS,
            });
        }
    };

    /**
     * Closes the dialog box and follows up on the operator's action
     *
     * @param {DialogActions} dialogAction The operators action on the dialog box
     * @returns {void}
     */
    const onDialogClose = async (dialogAction: DialogActions) => {
        setIsDialogVisible(false);

        if (dialogAction === DialogActions.CONFIRMED) {
            // Opening the dialog again replaces the ref while these sends are still pending
            const plans = confirmedPlans.current;
            const sendableBotIDs: number[] = [];
            const skippedBotIDs = new Map<SkipReasons, number[]>([
                [SkipReasons.NOT_READY, []],
                [SkipReasons.MISSION_CHANGED, []],
            ]);
            for (const botID of plans.keys()) {
                const skipReason = findSkipReason(botID, plans);
                if (skipReason === undefined) {
                    sendableBotIDs.push(botID);
                } else {
                    skippedBotIDs.get(skipReason).push(botID);
                }
            }
            skippedBotIDs.forEach((botIDs, skipReason) => warnOfSkippedBots(botIDs, skipReason));

            for (const botID of sendableBotIDs) {
                // A Bot or its mission can change while an earlier send is pending
                const skipReason = findSkipReason(botID, plans);
                if (skipReason !== undefined) {
                    warnOfSkippedBots([botID], skipReason);
                    continue;
                }

                const startMissionCommand: Command = {
                    bot_id: botID,
                    type: Command_CommandType.MISSION_PLAN,
                    plan: plans.get(botID),
                };
                const res = await sendBotCommand(startMissionCommand);
                if (!res.error) {
                    jaiaDispatch({ type: JaiaActions.SENT_COMMAND, command: startMissionCommand });
                }
            }
        }
    };

    return (
        <div>
            <Button
                className={"jaia-button"}
                aria-label={"start-all-missions"}
                onClick={() => handleClick()}
            >
                <Icon path={mdiPlay} size={MDI_BUTTON_SIZE} title="Start All Missions" />
            </Button>
            <StartAllMissionsDialog
                isVisible={isDialogVisible}
                botReadyStates={botReadyStates}
                numBots={props.bots.size}
                routeWarnings={routeWarnings}
                onClose={onDialogClose}
            />
            <TakeControlDialog
                isVisible={isTakeControlVisible}
                setIsTakeControlVisible={setIsTakeControlVisible}
                setIsDialogVisible={setIsDialogVisible}
                groupBotsByReadyState={groupBotsByReadyState}
            />
        </div>
    );
}

/**
 * Tells the operator which confirmed Bots were not sent a mission
 *
 * @param {number[]} botIDs Bots that were skipped
 * @param {SkipReasons} skipReason Why they were skipped
 * @returns {void}
 */
function warnOfSkippedBots(botIDs: number[], skipReason: SkipReasons) {
    if (botIDs.length === 0) {
        return;
    }
    const isPlural = botIDs.length > 1;
    const reason =
        skipReason === SkipReasons.NOT_READY
            ? `${isPlural ? "they are" : "it is"} no longer ready to start a mission`
            : `${isPlural ? "their missions" : "its mission"} changed since the confirmation dialog opened`;
    warning(
        `Mission not sent to Bot${isPlural ? "s" : ""}: ${botIDs.join(", ")} because ${reason}.`,
    );
}

/**
 * Maps each disabled code to an empty array to prevent undefined behavior
 *
 * @returns {Map<DisabledCodes, number[]>} Disabled codes mapped to an empty array for Bot IDs
 */
function initBotReadyStates() {
    const botReadyStates: DisabledCodeGroup[] = [
        [DisabledCodes.NONE, []],
        [DisabledCodes.NO_COMMS, []],
        [DisabledCodes.MISSION_STATE, []],
        [DisabledCodes.NO_MISSION, []],
        [DisabledCodes.NO_WAYPOINTS, []],
        [DisabledCodes.DOWNLOAD_QUEUE, []],
        [DisabledCodes.LOW_BATTERY, []],
    ];
    return botReadyStates;
}

/**
 * Checks whether the supplied Bot ID is associated with a mission
 *
 * @param {number} botID Used in mission lookup
 * @returns {boolean} True if the Bot does not have an assigned mission
 */
function isMissionUnassigned(botID: number) {
    return missionsManager.getMissionID(botID) === UNASSIGNED_ID;
}

/**
 * Checks whether the supplied battery percent is below the min threshold
 *
 * @param {number} batteryPercent Bot's battery percent
 * @returns {boolean} True if the Bots battery is below the min threshold
 */
function isCritiallyLowBattery(batteryPercent: number) {
    return batteryPercent < MIN_BATTERY_PERCENT;
}
