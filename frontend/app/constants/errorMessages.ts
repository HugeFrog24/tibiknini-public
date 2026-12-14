import { SvgIcon } from '@mui/material';
import SadIcon from '@mui/icons-material/SentimentVeryDissatisfied';
import FaceIcon from '@mui/icons-material/Face';
import AccountIcon from '@mui/icons-material/AccountCircle';
import ServerIcon from '@mui/icons-material/Storage';

interface ErrorInfo {
    emoji: typeof SvgIcon;
    message: string;
}

export interface ErrorData {
    [key: string | number]: ErrorInfo;
}

export const errorData: ErrorData = {
    400: {
        emoji: SadIcon,
        message: "That request could not be completed. Please check the address or try again."
    },
    401: {
        emoji: AccountIcon,
        message: "Access denied. We couldn't verify your ID."
    },
    403: {
        emoji: AccountIcon,
        message: "You don't have access to this page."
    },
    404: {
        emoji: SadIcon,
        message: "Error 404. We couldn't find the page you're looking for."
    },
    500: {
        emoji: ServerIcon,
        message: "Our servers are having a rough day. Please try again later."
    },
    503: {
        emoji: ServerIcon,
        message: "This part of the site is temporarily unavailable. Please try again later."
    },
    'Unknown': {
        emoji: FaceIcon,
        message: "Unknown error. Something unexpected happened on our side."
    }
};
