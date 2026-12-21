import React, { ReactNode, useContext } from "react";

import { JaiaDispatchContext } from "../../../context/JaiaContext";
import { JaiaActions } from "../../../context/jaia-actions";
import { BotAccordionNames, HubAccordionNames, JaiaAction } from "../../../types/context-types";
import { accordionTheme } from "../../../utils/style";

import { ThemeProvider } from "@mui/material";
import Accordion from "@mui/material/Accordion";
import Typography from "@mui/material/Typography";
import ExpandMoreIcon from "@mui/icons-material/ExpandMore";
import AccordionSummary from "@mui/material/AccordionSummary";
import AccordionDetails from "@mui/material/AccordionDetails";

type Props = ({ botAccordionName: BotAccordionNames } | { hubAccordionName: HubAccordionNames }) & {
    title: string;
    expanded: boolean;
    detailsClassName?: string;
    children: ReactNode;
};

export default function DetailsAccordion(props: Props) {
    const jaiaDispatch: React.Dispatch<JaiaAction> = useContext(JaiaDispatchContext);

    return (
        <ThemeProvider theme={accordionTheme}>
            <Accordion
                expanded={props.expanded}
                onChange={() => {
                    jaiaDispatch(
                        "botAccordionName" in props
                            ? {
                                  type: JaiaActions.CLICKED_BOT_ACCORDION,
                                  botAccordionName: props.botAccordionName,
                              }
                            : {
                                  type: JaiaActions.CLICKED_HUB_ACCORDION,
                                  hubAccordionName: props.hubAccordionName,
                              },
                    );
                }}
                className="accordion-container"
            >
                <AccordionSummary expandIcon={<ExpandMoreIcon />} className="accordion-summary">
                    <Typography>{props.title}</Typography>
                </AccordionSummary>
                <AccordionDetails className={props.detailsClassName}>
                    {props.children}
                </AccordionDetails>
            </Accordion>
        </ThemeProvider>
    );
}
